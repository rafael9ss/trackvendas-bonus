alter table public.projects
  add column if not exists ticket_medio_cents integer
  check (ticket_medio_cents is null or ticket_medio_cents > 0);
