-- Financial reports use BRL. Preserve each checkout's native amount and currency,
-- while exposing a nullable BRL equivalent for the customer-paid amount.
alter table public.orders
  add column currency text not null default 'BRL',
  add column native_gross_amount numeric,
  add column reported_gross_cents bigint,
  add column currency_conversion_status text not null default 'converted' check (currency_conversion_status in ('converted', 'missing_conversion'));

comment on column public.orders.currency is 'ISO 4217 currency used by the checkout for the native sale amount';
comment on column public.orders.native_gross_amount is 'Original checkout amount in orders.currency, in major currency units';
comment on column public.orders.reported_gross_cents is 'Customer-paid amount converted to the dashboard currency (BRL cents); null when a safe conversion is unavailable';
comment on column public.orders.currency_conversion_status is 'Marks foreign-currency orders whose producer proceeds could not be converted to BRL';

update public.orders
set native_gross_amount = gross_cents::numeric / 100,
    reported_gross_cents = gross_cents;

-- Repair Hotmart prices, producer receipts, and millisecond timestamps from the
-- saved webhook. Hotmart localizes purchase.price (for example COP) while the
-- producer commission can include an explicit BRL conversion.
with latest_hotmart as (
  select distinct on (
    r.project_id,
    coalesce(r.payload #>> '{data,purchase,transaction}', r.payload #>> '{data,purchase,order_id}', r.payload->>'id')
  )
    r.project_id,
    coalesce(r.payload #>> '{data,purchase,transaction}', r.payload #>> '{data,purchase,order_id}', r.payload->>'id') as external_id,
    r.payload
  from public.raw_webhook_events r
  where r.provider = 'hotmart'
    and r.processing_status = 'success'
    and nullif(coalesce(r.payload #>> '{data,purchase,transaction}', r.payload #>> '{data,purchase,order_id}', r.payload->>'id'), '') is not null
  order by
    r.project_id,
    coalesce(r.payload #>> '{data,purchase,transaction}', r.payload #>> '{data,purchase,order_id}', r.payload->>'id'),
    case when exists (
      select 1
      from jsonb_array_elements(
        case when jsonb_typeof(r.payload #> '{data,commissions}') = 'array' then r.payload #> '{data,commissions}' else '[]'::jsonb end
      ) as c(value)
      where lower(coalesce(c.value->>'source', '')) = 'producer'
        and upper(coalesce(c.value #>> '{currency_conversion,converted_to_currency}', '')) = 'BRL'
        and nullif(c.value #>> '{currency_conversion,converted_value}', '') is not null
    ) then 1 else 0 end desc,
    r.received_at desc
), normalized as (
  select
    o.id,
    upper(coalesce(nullif(p.payload #>> '{data,purchase,price,currency_value}', ''), nullif(p.payload #>> '{data,purchase,full_price,currency_value}', ''), 'BRL')) as currency,
    coalesce(
      case when btrim(p.payload #>> '{data,purchase,price,value}') ~ '^[+-]?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$' then btrim(p.payload #>> '{data,purchase,price,value}')::numeric end,
      case when btrim(p.payload #>> '{data,purchase,full_price,value}') ~ '^[+-]?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$' then btrim(p.payload #>> '{data,purchase,full_price,value}')::numeric end
    ) as native_gross_amount,
    (
      select sum(round(
        case
          when upper(coalesce(c.value #>> '{currency_conversion,converted_to_currency}', c.value #>> '{currency_conversion,currency_value}', '')) = 'BRL'
            and btrim(c.value #>> '{currency_conversion,converted_value}') ~ '^[+-]?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
            then btrim(c.value #>> '{currency_conversion,converted_value}')::numeric
          when upper(coalesce(c.value->>'currency_value', '')) = 'BRL'
            and btrim(c.value->>'value') ~ '^[+-]?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$'
            then btrim(c.value->>'value')::numeric
          else null
        end * 100
      ))::bigint
      from jsonb_array_elements(
        case when jsonb_typeof(p.payload #> '{data,commissions}') = 'array' then p.payload #> '{data,commissions}' else '[]'::jsonb end
      ) as c(value)
      where lower(coalesce(c.value->>'source', '')) = 'producer'
    ) as producer_net_brl_cents,
    p.payload #>> '{data,purchase,order_date}' as order_date,
    p.payload #>> '{data,purchase,approved_date}' as approved_date
  from public.orders o
  join latest_hotmart p on p.project_id = o.project_id and p.external_id = o.external_id
  where o.provider = 'hotmart'
)
update public.orders o
set currency = n.currency,
    native_gross_amount = n.native_gross_amount,
    reported_gross_cents = case when n.currency = 'BRL' and n.native_gross_amount is not null then round(n.native_gross_amount * 100)::bigint else null end,
    currency_conversion_status = case when n.currency = 'BRL' or n.producer_net_brl_cents is not null then 'converted' else 'missing_conversion' end,
    gross_cents = case when n.currency = 'BRL' and n.native_gross_amount is not null then round(n.native_gross_amount * 100)::bigint else 0 end,
    net_cents = case
      when n.currency = 'BRL' then coalesce(n.producer_net_brl_cents, o.net_cents)
      else coalesce(n.producer_net_brl_cents, 0)
    end,
    fee_cents = case
      when n.currency = 'BRL' and n.native_gross_amount is not null then greatest(0, round(n.native_gross_amount * 100)::bigint - coalesce(n.producer_net_brl_cents, o.net_cents))
      else 0
    end,
    transaction_at = case
      when n.order_date ~ '^[0-9]{13}$' then to_timestamp(n.order_date::numeric / 1000)
      when n.order_date ~ '^[0-9]{10}$' then to_timestamp(n.order_date::numeric)
      else o.transaction_at
    end,
    approved_at = case
      when n.approved_date ~ '^[0-9]{13}$' then to_timestamp(n.approved_date::numeric / 1000)
      when n.approved_date ~ '^[0-9]{10}$' then to_timestamp(n.approved_date::numeric)
      else o.approved_at
    end,
    updated_at = now()
from normalized n
where o.id = n.id
  and n.native_gross_amount is not null;

-- Existing Dash 2 USD insight rows were stored in dollars but summed as BRL.
-- PTAX had not published Oct 5 when this correction was prepared, so Oct 2's
-- latest published USD sell rate is carried forward for Oct 4 (Sunday) and Oct 5.
with fx(insight_date, rate_date, rate) as (
  values
    ('2026-10-04'::date, '2026-10-02'::date, 5.2238::numeric),
    ('2026-10-05'::date, '2026-10-02'::date, 5.2238::numeric)
)
update public.meta_insights_daily i
set raw_metrics = coalesce(i.raw_metrics, '{}'::jsonb) || jsonb_build_object(
      'native_spend_cents', i.spend_cents,
      'native_currency', upper(a.currency),
      'fx_rate_to_brl', fx.rate,
      'fx_rate_date', fx.rate_date,
      'fx_source', 'BCB_SGS_1_USD_SELL'
    ),
    spend_cents = round(i.spend_cents * fx.rate)::bigint
from public.ad_accounts a, fx
where a.id = i.ad_account_id
  and upper(a.currency) = 'USD'
  and i.insight_date = fx.insight_date
  and coalesce(i.raw_metrics->>'native_currency', '') = '';

-- Keep the saved one-day campaign snapshots consistent with the corrected spend.
-- Use the now-converted insight values as absolute targets, so this is safe if a
-- snapshot was already refreshed after the new sync code was deployed.
with fx(insight_date) as (
  values ('2026-10-04'::date), ('2026-10-05'::date)
), converted as (
  select
    s.id,
    coalesce(sum(i.spend_cents), 0)::bigint as spend_cents,
    s.revenue_cents,
    p.meta_tax_rate_bps
  from public.meta_metric_snapshots s
  join public.projects p on p.id = s.project_id
  join fx on fx.insight_date = s.period_start and s.period_start = s.period_end
  join public.meta_insights_daily i on i.project_id = s.project_id and i.external_id = s.external_id and i.level = 'campaign' and i.insight_date = fx.insight_date
  join public.ad_accounts a on a.id = i.ad_account_id and upper(a.currency) = 'USD'
  where s.level = 'campaign'
  group by s.id, s.revenue_cents, p.meta_tax_rate_bps
)
update public.meta_metric_snapshots s
set spend_cents = c.spend_cents,
    net_revenue_cents = c.revenue_cents - round(c.spend_cents * greatest(0, c.meta_tax_rate_bps) / 10000)::bigint,
    roas = case when c.spend_cents > 0 then round(c.revenue_cents::numeric / c.spend_cents, 4) else null end,
    roi = case when c.spend_cents > 0 then round((c.revenue_cents - round(c.spend_cents * greatest(0, c.meta_tax_rate_bps) / 10000)::bigint)::numeric / c.spend_cents, 4) else null end
from converted c
where s.id = c.id;
