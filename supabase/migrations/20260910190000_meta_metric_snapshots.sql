-- Histórico de métricas por campanha: uma linha por campanha a cada sync do Meta.
-- Alimenta o painel "Mudanças desde o último sync" (ROI/Faturamento/Gasto antes → agora).
-- Idempotente de propósito: pode ser aplicada mais de uma vez.

create table if not exists public.meta_metric_snapshots (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  sync_run_id uuid references public.sync_runs(id) on delete set null,
  level public.ad_level not null default 'campaign',
  external_id text not null,
  name text not null default '',
  period_start date not null,
  period_end date not null,
  captured_at timestamptz not null default now(),
  spend_cents bigint not null default 0,
  revenue_cents bigint not null default 0,
  net_revenue_cents bigint not null default 0,
  sales integer not null default 0,
  roas numeric(12,4),
  roi numeric(12,4)
);

create index if not exists meta_metric_snapshots_lookup_idx
  on public.meta_metric_snapshots (project_id, period_start, period_end, external_id, captured_at desc);
create index if not exists meta_metric_snapshots_prune_idx
  on public.meta_metric_snapshots (captured_at);

alter table public.meta_metric_snapshots enable row level security;

drop policy if exists "owners read metric snapshots" on public.meta_metric_snapshots;
create policy "owners read metric snapshots" on public.meta_metric_snapshots
  for select to authenticated
  using (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid())));

grant select on public.meta_metric_snapshots to authenticated;
