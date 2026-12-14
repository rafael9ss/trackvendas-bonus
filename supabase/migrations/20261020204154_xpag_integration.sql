-- XPag is an inbound payment receiver. A checkout must explicitly send its
-- webhook_url; creating this row does not connect the provider.
alter table public.products drop constraint if exists products_provider_check;
alter table public.products add constraint products_provider_check
  check (provider in ('payt','vega','wiapy','hotmart','mundipay','xpag'));
alter table public.orders drop constraint if exists orders_provider_check;
alter table public.orders add constraint orders_provider_check
  check (provider in ('payt','vega','wiapy','hotmart','mundipay','xpag'));
alter table public.integrations drop constraint if exists integrations_kind_check;
alter table public.integrations add constraint integrations_kind_check
  check (kind in ('meta','pixel','payt','vega','wiapy','hotmart','mundipay','xpag'));

-- Keep authoritative dispute state past raw-event retention. e2e is the order's
-- external_id, unique per project/provider/payment, including reusable keys.
alter table public.orders add column xpag_state text
  check (xpag_state in ('confirmed','med','med_closed_merchant','med_closed_payer'));
alter table public.orders add column xpag_raw_event_id uuid;
alter table public.orders add column native_fee_amount numeric;
alter table public.orders add column native_net_amount numeric;
comment on column public.orders.native_fee_amount is 'Provider fee in original currency major units, when explicitly provided.';
comment on column public.orders.native_net_amount is 'Amount minus provider fee in original currency major units.';
comment on column public.orders.xpag_raw_event_id is
  'Raw event accepted for XPag state; no FK because raw payloads expire.';

-- This guard runs within the upsert row lock, so concurrent/reordered callbacks
-- cannot reopen a closed MED or overwrite its financial data. Closed is final;
-- ordinary confirmed callbacks never reverse an open dispute.
create or replace function private.guard_xpag_payment_state()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.provider <> 'xpag' then return new; end if;
  if new.xpag_state is null then raise exception 'XPag payment state required'; end if;
  if tg_op = 'UPDATE' then
    -- Administrative project moves/metadata updates do not apply a new event.
    if new.xpag_state is not distinct from old.xpag_state
       and new.xpag_raw_event_id is not distinct from old.xpag_raw_event_id then
      return new;
    end if;
    if old.xpag_state in ('med_closed_merchant','med_closed_payer')
       or (old.xpag_state = 'med' and new.xpag_state = 'confirmed') then
      return old;
    end if;
  end if;
  new.status := case when new.xpag_state in ('confirmed','med_closed_merchant')
    then 'approved'::public.sale_status else 'chargeback'::public.sale_status end;
  return new;
end;
$$;
revoke all on function private.guard_xpag_payment_state() from public, anon, authenticated;
create trigger orders_xpag_state_guard before insert or update on public.orders
  for each row execute function private.guard_xpag_payment_state();

create or replace function private.bootstrap_xpag_integration()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.integrations(project_id,kind,name,status,detail)
    values(new.id,'xpag','XPag','attention','Aguardando o primeiro pagamento real via webhook')
    on conflict(project_id,kind) do nothing;
  return new;
end;
$$;
revoke all on function private.bootstrap_xpag_integration() from public, anon, authenticated;
create trigger projects_bootstrap_xpag after insert on public.projects
  for each row execute function private.bootstrap_xpag_integration();
insert into public.integrations(project_id,kind,name,status,detail)
  select id,'xpag','XPag','attention','Aguardando o primeiro pagamento real via webhook'
  from public.projects on conflict(project_id,kind) do nothing;

-- Extend only the provider allowlist, keeping the current account/profile
-- validation, service-role grants and project ownership contract untouched.
do $$
declare definition text; updated_definition text;
begin
  select pg_get_functiondef('public.create_project_with_meta(uuid,text,text,uuid,jsonb,text,text[],text[])'::regprocedure)
    into definition;
  updated_definition := replace(definition,
    '''payt'',''vega'',''wiapy'',''hotmart'',''mundipay''',
    '''payt'',''vega'',''wiapy'',''hotmart'',''mundipay'',''xpag''');
  if updated_definition = definition then raise exception 'Onboarding provider allowlist changed; review migration'; end if;
  execute updated_definition;
end;
$$;
