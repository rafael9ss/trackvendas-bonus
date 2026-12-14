-- Browser context of the visit, reused on server-side Purchase events so Meta can match the buyer.
alter table public.attribution_touches
  add column if not exists client_ip text,
  add column if not exists client_user_agent text;

create index if not exists attribution_touches_fbc_idx on public.attribution_touches(project_id, fbc) where fbc is not null;
create index if not exists attribution_touches_fbp_idx on public.attribution_touches(project_id, fbp) where fbp is not null;
