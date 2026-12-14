-- Guarda o desempenho visível no dashboard antes de cada alteração de orçamento.
-- A tabela da interface mostra o registro mais recente; este histórico permanece
-- disponível mesmo depois de novas sincronizações.
create table if not exists public.meta_budget_change_snapshots (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  level public.ad_level not null,
  external_id text not null,
  name text not null default '',
  changed_at timestamptz not null default now(),
  period_start date not null,
  period_end date not null,
  budget_before_cents bigint,
  budget_after_cents bigint not null,
  spend_cents bigint not null default 0,
  profit_cents bigint not null default 0,
  sales integer not null default 0,
  roi numeric(12,4),
  constraint meta_budget_change_period_check check (period_start <= period_end),
  constraint meta_budget_change_sales_check check (sales >= 0)
);

create index if not exists meta_budget_change_latest_idx
  on public.meta_budget_change_snapshots (project_id, level, external_id, changed_at desc);

alter table public.meta_budget_change_snapshots enable row level security;

drop policy if exists "owners read budget change snapshots" on public.meta_budget_change_snapshots;
create policy "owners read budget change snapshots" on public.meta_budget_change_snapshots
  for select to authenticated
  using (exists (select 1 from public.projects p where p.id = project_id and p.owner_id = (select auth.uid())));

grant select on public.meta_budget_change_snapshots to authenticated;
grant insert on public.meta_budget_change_snapshots to service_role;
