-- Repair previously persisted Meta action fields. Meta returns overlapping
-- variants of one action; canonical actions take precedence over fallbacks.
with canonical_actions as (
  select
    id,
    coalesce(
      (select sum((action->>'value')::numeric)::bigint from jsonb_array_elements(coalesce(raw_metrics->'actions', '[]'::jsonb)) action where lower(action->>'action_type') = 'landing_page_view'),
      (select sum((action->>'value')::numeric)::bigint from jsonb_array_elements(coalesce(raw_metrics->'actions', '[]'::jsonb)) action where lower(action->>'action_type') = 'landing_page_view_complete'),
      (select sum((action->>'value')::numeric)::bigint from jsonb_array_elements(coalesce(raw_metrics->'actions', '[]'::jsonb)) action where lower(action->>'action_type') = 'omni_landing_page_view'),
      0
    ) as page_views,
    coalesce(
      (select sum((action->>'value')::numeric)::bigint from jsonb_array_elements(coalesce(raw_metrics->'actions', '[]'::jsonb)) action where lower(action->>'action_type') = 'view_content'),
      (select sum((action->>'value')::numeric)::bigint from jsonb_array_elements(coalesce(raw_metrics->'actions', '[]'::jsonb)) action where lower(action->>'action_type') = 'view_content_view'),
      (select sum((action->>'value')::numeric)::bigint from jsonb_array_elements(coalesce(raw_metrics->'actions', '[]'::jsonb)) action where lower(action->>'action_type') = 'omni_view_content'),
      0
    ) as view_content,
    coalesce(
      (select sum((action->>'value')::numeric)::bigint from jsonb_array_elements(coalesce(raw_metrics->'actions', '[]'::jsonb)) action where lower(action->>'action_type') = 'initiate_checkout'),
      (select sum((action->>'value')::numeric)::bigint from jsonb_array_elements(coalesce(raw_metrics->'actions', '[]'::jsonb)) action where lower(action->>'action_type') = 'checkout_initiated'),
      (select sum((action->>'value')::numeric)::bigint from jsonb_array_elements(coalesce(raw_metrics->'actions', '[]'::jsonb)) action where lower(action->>'action_type') = 'offsite_conversion.fb_pixel_initiate_checkout'),
      (select sum((action->>'value')::numeric)::bigint from jsonb_array_elements(coalesce(raw_metrics->'actions', '[]'::jsonb)) action where lower(action->>'action_type') = 'omni_initiated_checkout'),
      0
    ) as initiated_checkouts
  from public.meta_insights_daily
)
update public.meta_insights_daily insight
set page_views = canonical.page_views,
    view_content = canonical.view_content,
    initiated_checkouts = canonical.initiated_checkouts,
    raw_metrics = jsonb_set(
      jsonb_set(insight.raw_metrics, '{view_content}', to_jsonb(canonical.view_content), true),
      '{initiate_checkout}', to_jsonb(canonical.initiated_checkouts), true
    )
from canonical_actions canonical
where insight.id = canonical.id;

-- Repair Payt historical timestamps and Meta attribution from retained
-- webhook payloads so financial dates and campaign attribution are stable.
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
set transaction_at = coalesce(source.transaction_at::timestamptz, order_row.transaction_at),
    approved_at = coalesce(source.approved_at::timestamptz, order_row.approved_at),
    product_name = coalesce(source.product_name, order_row.product_name),
    utm_source = coalesce(source.sources->>'utm_source', order_row.utm_source),
    utm_medium = coalesce(regexp_replace(source.sources->>'utm_medium', '\|[0-9]{5,30}(?:::.*)?$', ''), order_row.utm_medium),
    utm_campaign = coalesce(regexp_replace(source.sources->>'utm_campaign', '\|[0-9]{5,30}(?:::.*)?$', ''), order_row.utm_campaign),
    utm_content = coalesce(regexp_replace(source.sources->>'utm_content', '\|[0-9]{5,30}(?:::.*)?$', ''), order_row.utm_content),
    utm_term = coalesce(source.sources->>'utm_term', order_row.utm_term),
    campaign_id = coalesce(substring(source.sources->>'utm_campaign' from '\|([0-9]{5,30})(?:::|$)'), order_row.campaign_id),
    adset_id = coalesce(substring(source.sources->>'utm_medium' from '\|([0-9]{5,30})(?:::|$)'), order_row.adset_id),
    ad_id = coalesce(substring(source.sources->>'utm_content' from '\|([0-9]{5,30})(?:::|$)'), order_row.ad_id),
    fbc = coalesce(source.query_params->>'fbc', source.query_params->>'fbclid', order_row.fbc),
    fbp = coalesce(source.query_params->>'fbp', order_row.fbp)
from latest_paid_payt source
where order_row.project_id = source.project_id
  and order_row.provider = 'payt'
  and order_row.external_id = source.external_id;
