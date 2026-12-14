alter table public.projects
  add column if not exists meta_tax_rate_bps smallint not null default 0
  check (meta_tax_rate_bps between 0 and 10000);
