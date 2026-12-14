-- Backend hardening: foreign-key indexes, bounded event retention and retry preservation.
create index if not exists orders_primary_product_id_idx on public.orders(primary_product_id);
create index if not exists meta_insights_ad_account_id_idx on public.meta_insights_daily(ad_account_id);
create index if not exists capi_deliveries_order_id_idx on public.capi_deliveries(order_id);
create index if not exists capi_deliveries_tracking_event_id_idx on public.capi_deliveries(tracking_event_id);
create index if not exists integration_secrets_project_id_idx on public.integration_secrets(project_id);
create index if not exists meta_oauth_states_project_id_idx on public.meta_oauth_states(project_id);
create index if not exists meta_oauth_states_user_id_idx on public.meta_oauth_states(user_id);
create index if not exists capi_deliveries_retry_idx on public.capi_deliveries(status, next_attempt_at)
  where status in ('failed', 'processing');

-- Atomically claim a delivery before contacting Meta. This closes the race where two
-- webhook requests could both observe an absent/failed row and send the same event.
create or replace function public.claim_capi_delivery(
  p_project_id uuid,
  p_order_id uuid,
  p_tracking_event_id uuid,
  p_event_id text,
  p_event_name text,
  p_force boolean default false
)
returns table(claimed boolean, attempts integer, reason text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_status public.delivery_status;
  current_attempts integer;
  current_next_attempt timestamptz;
begin
  if p_event_name not in ('PageView', 'ViewContent', 'InitiateCheckout', 'Purchase') then
    raise exception 'Evento CAPI inválido';
  end if;

  insert into public.capi_deliveries(project_id, order_id, tracking_event_id, event_id, event_name, status, attempts, next_attempt_at)
  values (p_project_id, p_order_id, p_tracking_event_id, p_event_id, p_event_name, 'processing', 1, null)
  on conflict (project_id, event_id, event_name) do nothing;
  if found then
    return query select true, 1, null::text;
    return;
  end if;

  select d.status, d.attempts, d.next_attempt_at
    into current_status, current_attempts, current_next_attempt
  from public.capi_deliveries d
  where d.project_id = p_project_id and d.event_id = p_event_id and d.event_name = p_event_name
  for update;

  if current_status = 'success' then
    return query select false, current_attempts, 'already_delivered'::text;
    return;
  end if;
  if current_status = 'processing' and (select updated_at from public.capi_deliveries where project_id = p_project_id and event_id = p_event_id and event_name = p_event_name) > now() - interval '10 minutes' then
    return query select false, current_attempts, 'delivery_in_progress'::text;
    return;
  end if;
  if current_status = 'failed' and not p_force and current_next_attempt is not null and current_next_attempt > now() then
    return query select false, current_attempts, 'retry_scheduled'::text;
    return;
  end if;

  update public.capi_deliveries d
  set status = 'processing', attempts = current_attempts + 1, next_attempt_at = null,
      order_id = coalesce(p_order_id, d.order_id), tracking_event_id = coalesce(p_tracking_event_id, d.tracking_event_id)
  where d.project_id = p_project_id and d.event_id = p_event_id and d.event_name = p_event_name;
  return query select true, current_attempts + 1, null::text;
end;
$$;

revoke all on function public.claim_capi_delivery(uuid, uuid, uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.claim_capi_delivery(uuid, uuid, uuid, text, text, boolean) to service_role;

alter table public.tracking_events
  add column if not exists expires_at timestamptz not null default (now() + interval '30 days');
alter table public.event_logs
  add column if not exists expires_at timestamptz not null default (now() + interval '30 days');
update public.tracking_events set expires_at = coalesce(expires_at, created_at + interval '30 days') where expires_at is null;
update public.event_logs set expires_at = coalesce(expires_at, occurred_at + interval '30 days') where expires_at is null;
create index if not exists tracking_events_expiry_idx on public.tracking_events(expires_at);
create index if not exists attribution_touches_expiry_idx on public.attribution_touches(expires_at);
create index if not exists event_logs_expiry_idx on public.event_logs(expires_at);

-- Keep delivery records available for diagnostics/retry if an order or tracking event is removed.
alter table public.capi_deliveries drop constraint if exists capi_deliveries_order_id_fkey;
alter table public.capi_deliveries add constraint capi_deliveries_order_id_fkey
  foreign key (order_id) references public.orders(id) on delete set null;
alter table public.capi_deliveries drop constraint if exists capi_deliveries_tracking_event_id_fkey;
alter table public.capi_deliveries add constraint capi_deliveries_tracking_event_id_fkey
  foreign key (tracking_event_id) references public.tracking_events(id) on delete set null;

-- Keep the original webhook retention job and extend it to all temporary event tables.
select cron.unschedule(jobid) from cron.job where jobname = 'trackvendas-purge-webhook-payloads';
select cron.schedule(
  'trackvendas-purge-webhook-payloads', '17 3 * * *',
  $$
    delete from public.raw_webhook_events where expires_at < now();
    delete from public.tracking_events where expires_at < now();
    delete from public.attribution_touches where expires_at < now();
    delete from public.event_logs where expires_at < now();
  $$
);
