-- Payt stores the amount receivable by the producer in its commission list.
-- Earlier webhook versions only persisted the checkout total, so repair rows
-- that have a confirmed Payt payment and an available producer commission.
with paid_payt as (
  select distinct on (r.project_id, r.payload->>'transaction_id')
    r.project_id,
    r.payload->>'transaction_id' as external_id,
    (r.payload->'transaction'->>'total_price')::bigint as gross_cents,
    (
      select sum((commission->>'amount')::bigint)
      from jsonb_array_elements(coalesce(r.payload->'commission', '[]'::jsonb)) as commission
      where lower(commission->>'type') = 'producer'
    ) as net_cents
  from public.raw_webhook_events r
  where r.provider = 'payt'
    and lower(coalesce(r.payload->>'status', '')) = 'paid'
    and coalesce(r.payload->'transaction'->>'total_price', '') ~ '^\d+$'
  order by r.project_id, r.payload->>'transaction_id', r.received_at desc
)
update public.orders o
set gross_cents = p.gross_cents,
    net_cents = p.net_cents,
    fee_cents = greatest(0, p.gross_cents - p.net_cents)
from paid_payt p
where o.project_id = p.project_id
  and o.provider = 'payt'
  and o.external_id = p.external_id
  and p.gross_cents > 0
  and p.net_cents > 0
  and (o.gross_cents, o.net_cents, o.fee_cents) is distinct from (p.gross_cents, p.net_cents, greatest(0, p.gross_cents - p.net_cents));
