alter table public.projects
  add column if not exists default_ad_account_id uuid references public.ad_accounts(id) on delete set null;

create index if not exists projects_default_ad_account_id_idx
  on public.projects(default_ad_account_id);
