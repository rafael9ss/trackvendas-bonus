-- Payt timestamps are emitted without an offset and represent Sao Paulo time.
-- Recover full Meta attribution from the checkout UTM fields without relying
-- on regex semantics in historical migrations.
with latest_paid_payt as (
  select distinct on (raw.project_id, raw.payload->>'transaction_id')
    raw.project_id,
    raw.payload->>'transaction_id' as external_id,
    raw.payload->'transaction'->>'created_at' as transaction_at,
    raw.payload->'transaction'->>'paid_at' as approved_at,
    raw.payload->'product'->>'name' as product_name,
    raw.payload->'link'->'sources' as sources,
    raw.payload->'link'->'query_params' as query_params
  from public.raw_webhook_events raw
  where raw.provider = 'payt'
    and lower(coalesce(raw.payload->>'status', '')) = 'paid'
  order by raw.project_id, raw.payload->>'transaction_id', raw.received_at desc
)
update public.orders order_row
set transaction_at = coalesce(source.transaction_at::timestamp at time zone 'America/Sao_Paulo', order_row.transaction_at),
    approved_at = coalesce(source.approved_at::timestamp at time zone 'America/Sao_Paulo', order_row.approved_at),
    product_name = coalesce(source.product_name, order_row.product_name),
    utm_source = coalesce(source.sources->>'utm_source', order_row.utm_source),
    utm_medium = coalesce(nullif(split_part(source.sources->>'utm_medium', '|', 1), ''), order_row.utm_medium),
    utm_campaign = coalesce(nullif(split_part(source.sources->>'utm_campaign', '|', 1), ''), order_row.utm_campaign),
    utm_content = coalesce(nullif(split_part(source.sources->>'utm_content', '|', 1), ''), order_row.utm_content),
    utm_term = coalesce(source.sources->>'utm_term', order_row.utm_term),
    campaign_id = coalesce(nullif(split_part(split_part(source.sources->>'utm_campaign', '|', 2), '::', 1), ''), order_row.campaign_id),
    adset_id = coalesce(nullif(split_part(split_part(source.sources->>'utm_medium', '|', 2), '::', 1), ''), order_row.adset_id),
    ad_id = coalesce(nullif(split_part(split_part(source.sources->>'utm_content', '|', 2), '::', 1), ''), order_row.ad_id),
    fbc = coalesce(source.query_params->>'fbc', source.query_params->>'fbclid', order_row.fbc),
    fbp = coalesce(source.query_params->>'fbp', order_row.fbp)
from latest_paid_payt source
where order_row.project_id = source.project_id
  and order_row.provider = 'payt'
  and order_row.external_id = source.external_id;
