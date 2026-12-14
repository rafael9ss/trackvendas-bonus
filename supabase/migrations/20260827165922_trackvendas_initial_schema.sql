create extension if not exists pgcrypto;
create extension if not exists pg_cron;
create extension if not exists pg_net;
create extension if not exists supabase_vault with schema vault;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create type public.sale_status as enum (
  'pending', 'approved', 'refused', 'canceled', 'expired', 'refunded', 'chargeback', 'abandoned'
);
create type public.integration_status as enum ('connected', 'attention', 'disconnected');
create type public.delivery_status as enum ('processing', 'success', 'failed');
create type public.ad_level as enum ('account', 'campaign', 'adset', 'ad');

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 80),
  slug text not null check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  public_key text not null unique default ('tv_pub_' || encode(extensions.gen_random_bytes(16), 'hex')),
  webhook_token text not null unique default ('tv_hook_' || encode(extensions.gen_random_bytes(24), 'hex')),
  currency text not null default 'BRL' check (currency = 'BRL'),
  timezone text not null default 'America/Sao_Paulo' check (timezone = 'America/Sao_Paulo'),
  tracking_start_at timestamptz not null default ((date_trunc('day', now() at time zone 'America/Sao_Paulo') + interval '1 day') at time zone 'America/Sao_Paulo'),
  tracking_domains text[] not null default '{}',
  checkout_domains text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, slug)
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  provider text not null check (provider in ('payt','vega','wiapy','hotmart')),
  external_id text not null,
  name text not null,
  unit_cost_cents bigint not null default 0 check (unit_cost_cents >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, provider, external_id)
);

create table public.integrations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  kind text not null check (kind in ('meta','pixel','payt','vega','wiapy','hotmart')),
  name text not null,
  status public.integration_status not null default 'disconnected',
  detail text not null default '',
  secret_ref text,
  config jsonb not null default '{}'::jsonb,
  last_event_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, kind)
);

create table public.ad_accounts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  external_id text not null,
  name text not null,
  timezone text not null default 'America/Sao_Paulo',
  currency text not null default 'BRL',
  active boolean not null default true,
  last_sync_at timestamptz,
  created_at timestamptz not null default now(),
  unique (project_id, external_id)
);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  provider text not null check (provider in ('payt','vega','wiapy','hotmart')),
  external_id text not null,
  primary_product_id uuid references public.products(id) on delete set null,
  product_name text not null default 'Produto não identificado',
  status public.sale_status not null,
  payment_method text not null default 'other',
  gross_cents bigint not null default 0,
  fee_cents bigint not null default 0,
  net_cents bigint not null default 0,
  buyer_hash text,
  transaction_at timestamptz not null,
  approved_at timestamptz,
  refunded_at timestamptz,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_content text,
  utm_term text,
  campaign_id text,
  adset_id text,
  ad_id text,
  placement text,
  fbc text,
  fbp text,
  email_hash text,
  phone_hash text,
  last_event_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, provider, external_id)
);

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  external_product_id text,
  name text not null,
  quantity integer not null default 1 check (quantity > 0),
  unit_price_cents bigint not null default 0,
  created_at timestamptz not null default now()
);

create table public.attribution_touches (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  session_id text not null,
  touch_type text not null check (touch_type in ('first','last')),
  occurred_at timestamptz not null,
  landing_url text,
  referrer text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_content text,
  utm_term text,
  campaign_id text,
  adset_id text,
  ad_id text,
  placement text,
  fbc text,
  fbp text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (project_id, session_id, touch_type)
);

create table public.tracking_events (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  event_id text not null,
  session_id text not null,
  event_name text not null check (event_name in ('page_view','view_content','initiate_checkout','purchase')),
  event_time timestamptz not null,
  page_url text,
  page_title text,
  properties jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (project_id, event_id)
);

create table public.event_logs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  occurred_at timestamptz not null default now(),
  source text not null,
  event text not null,
  status public.delivery_status not null,
  page text,
  external_id text,
  message text,
  metadata jsonb not null default '{}'::jsonb
);

create table public.meta_insights_daily (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  ad_account_id uuid references public.ad_accounts(id) on delete cascade,
  insight_date date not null,
  level public.ad_level not null,
  external_id text not null,
  campaign_id text,
  adset_id text,
  ad_id text,
  name text not null,
  delivery_status text,
  spend_cents bigint not null default 0,
  impressions bigint not null default 0,
  clicks bigint not null default 0,
  page_views bigint not null default 0,
  initiated_checkouts bigint not null default 0,
  video_views bigint not null default 0,
  hook_rate numeric(8,5),
  hold_rate numeric(8,5),
  raw_metrics jsonb not null default '{}'::jsonb,
  synced_at timestamptz not null default now(),
  unique (project_id, insight_date, level, external_id)
);

create table public.capi_deliveries (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  order_id uuid references public.orders(id) on delete cascade,
  tracking_event_id uuid references public.tracking_events(id) on delete cascade,
  event_id text not null,
  event_name text not null,
  status public.delivery_status not null default 'processing',
  attempts integer not null default 0,
  next_attempt_at timestamptz,
  response_code integer,
  response_body jsonb,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, event_id, event_name)
);

create table public.raw_webhook_events (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  provider text not null,
  event_key text not null,
  headers jsonb not null default '{}'::jsonb,
  payload jsonb not null,
  payload_hash text not null,
  processing_status public.delivery_status not null default 'processing',
  processing_error text,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  expires_at timestamptz not null default now() + interval '30 days',
  unique (project_id, provider, payload_hash)
);

create table public.sync_runs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  integration_kind text not null,
  status public.delivery_status not null default 'processing',
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  records_read integer not null default 0,
  records_written integer not null default 0,
  error text,
  metadata jsonb not null default '{}'::jsonb
);

create index projects_owner_id_idx on public.projects(owner_id);
create index products_project_id_idx on public.products(project_id);
create index integrations_project_id_idx on public.integrations(project_id);
create index ad_accounts_project_id_idx on public.ad_accounts(project_id);
create index orders_project_id_transaction_at_idx on public.orders(project_id, transaction_at desc);
create index orders_campaign_id_idx on public.orders(campaign_id);
create index orders_adset_id_idx on public.orders(adset_id);
create index orders_ad_id_idx on public.orders(ad_id);
create index order_items_order_id_idx on public.order_items(order_id);
create index attribution_touches_project_id_idx on public.attribution_touches(project_id);
create index tracking_events_project_id_event_time_idx on public.tracking_events(project_id, event_time desc);
create index event_logs_project_id_occurred_at_idx on public.event_logs(project_id, occurred_at desc);
create index meta_insights_project_date_idx on public.meta_insights_daily(project_id, insight_date desc);
create index capi_deliveries_project_id_idx on public.capi_deliveries(project_id);
create index raw_webhook_events_project_id_idx on public.raw_webhook_events(project_id);
create index raw_webhook_events_expiry_idx on public.raw_webhook_events(expires_at);
create index sync_runs_project_id_idx on public.sync_runs(project_id);

select cron.schedule(
  'trackvendas-purge-webhook-payloads',
  '17 3 * * *',
  $$delete from public.raw_webhook_events where expires_at < now()$$
);

-- Cadastre no Vault `trackvendas_project_url` e `trackvendas_internal_secret`.
-- O mesmo segredo interno deve existir nas Edge Functions como TRACKVENDAS_INTERNAL_SECRET.
select cron.schedule(
  'trackvendas-meta-sync',
  '*/15 * * * *',
  $$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'trackvendas_project_url') || '/functions/v1/meta-sync',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-trackvendas-internal', (select decrypted_secret from vault.decrypted_secrets where name = 'trackvendas_internal_secret')
      ),
      body := '{}'::jsonb
    )
    where exists (select 1 from vault.decrypted_secrets where name = 'trackvendas_project_url')
      and exists (select 1 from vault.decrypted_secrets where name = 'trackvendas_internal_secret');
  $$
);

select cron.schedule(
  'trackvendas-capi-retry',
  '*/5 * * * *',
  $$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'trackvendas_project_url') || '/functions/v1/capi-retry',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-trackvendas-internal', (select decrypted_secret from vault.decrypted_secrets where name = 'trackvendas_internal_secret')
      ),
      body := '{}'::jsonb
    )
    where exists (select 1 from vault.decrypted_secrets where name = 'trackvendas_project_url')
      and exists (select 1 from vault.decrypted_secrets where name = 'trackvendas_internal_secret');
  $$
);

create function private.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end;
$$;

create function private.bootstrap_project()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.integrations (project_id, kind, name, detail) values
    (new.id, 'meta', 'Meta Ads', 'Configure contas e secret do token'),
    (new.id, 'pixel', 'Pixel + CAPI', 'Configure Pixel ID e secret CAPI'),
    (new.id, 'payt', 'Payt', 'Postback V1'),
    (new.id, 'vega', 'Vega Checkout', 'Webhooks 1.0'),
    (new.id, 'wiapy', 'Wiapy', 'Authorization obrigatório'),
    (new.id, 'hotmart', 'Hotmart', 'Webhook 2.0 e HOTTOK');
  return new;
end;
$$;

create trigger projects_updated_at before update on public.projects for each row execute function private.set_updated_at();
create trigger products_updated_at before update on public.products for each row execute function private.set_updated_at();
create trigger integrations_updated_at before update on public.integrations for each row execute function private.set_updated_at();
create trigger orders_updated_at before update on public.orders for each row execute function private.set_updated_at();
create trigger capi_deliveries_updated_at before update on public.capi_deliveries for each row execute function private.set_updated_at();
create trigger projects_bootstrap after insert on public.projects for each row execute function private.bootstrap_project();

create view public.project_dashboard_metrics with (security_invoker = true) as
select
  p.id as project_id,
  count(o.id) filter (where o.status = 'approved') as approved_orders,
  count(o.id) filter (where o.status = 'pending') as pending_orders,
  coalesce(sum(o.gross_cents) filter (where o.status = 'approved'), 0) as gross_cents,
  coalesce(sum(o.net_cents) filter (where o.status = 'approved'), 0) as net_cents,
  coalesce(sum(o.gross_cents) filter (where o.status = 'pending'), 0) as pending_cents,
  coalesce(sum(o.gross_cents) filter (where o.status = 'refunded'), 0) as refunded_cents,
  coalesce(sum(o.gross_cents) filter (where o.status = 'chargeback'), 0) as chargeback_cents
from public.projects p
left join public.orders o on o.project_id = p.id
group by p.id;

alter table public.projects enable row level security;
alter table public.products enable row level security;
alter table public.integrations enable row level security;
alter table public.ad_accounts enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.attribution_touches enable row level security;
alter table public.tracking_events enable row level security;
alter table public.event_logs enable row level security;
alter table public.meta_insights_daily enable row level security;
alter table public.capi_deliveries enable row level security;
alter table public.raw_webhook_events enable row level security;
alter table public.sync_runs enable row level security;

create policy "owners manage projects" on public.projects for all to authenticated
using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

create policy "owners manage products" on public.products for all to authenticated
using (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid())))
with check (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid())));
create policy "owners manage integrations" on public.integrations for all to authenticated
using (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid())))
with check (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid())));
create policy "owners manage ad accounts" on public.ad_accounts for all to authenticated
using (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid())))
with check (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid())));

create policy "owners read orders" on public.orders for select to authenticated using (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid())));
create policy "owners read order items" on public.order_items for select to authenticated using (exists (select 1 from public.orders o join public.projects p on p.id = o.project_id where o.id = order_id and p.owner_id = (select auth.uid())));
create policy "owners read touches" on public.attribution_touches for select to authenticated using (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid())));
create policy "owners read tracking events" on public.tracking_events for select to authenticated using (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid())));
create policy "owners read event logs" on public.event_logs for select to authenticated using (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid())));
create policy "owners read meta insights" on public.meta_insights_daily for select to authenticated using (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid())));
create policy "owners read capi deliveries" on public.capi_deliveries for select to authenticated using (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid())));
create policy "owners read raw events" on public.raw_webhook_events for select to authenticated using (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid())));
create policy "owners read sync runs" on public.sync_runs for select to authenticated using (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid())));

revoke all on all tables in schema public from anon;
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.projects, public.products, public.integrations, public.ad_accounts to authenticated;
grant select on public.orders, public.order_items, public.attribution_touches, public.tracking_events, public.event_logs, public.meta_insights_daily, public.capi_deliveries, public.raw_webhook_events, public.sync_runs, public.project_dashboard_metrics to authenticated;

revoke execute on function private.set_updated_at() from public, anon, authenticated;
revoke execute on function private.bootstrap_project() from public, anon, authenticated;
