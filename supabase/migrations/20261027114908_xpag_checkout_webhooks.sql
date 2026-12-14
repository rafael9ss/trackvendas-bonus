-- Secrets stay in Vault and are readable only by service-role functions.
alter table public.integration_secrets drop constraint if exists integration_secrets_kind_check;
alter table public.integration_secrets add constraint integration_secrets_kind_check check (kind in ('meta', 'pixel', 'xpag'));
do $$
declare def text; changed text;
begin
  select pg_get_functiondef('public.save_integration_secret(uuid,text,text,timestamptz)'::regprocedure) into def;
  changed := replace(def, '''meta'', ''pixel''', '''meta'', ''pixel'', ''xpag''');
  if changed = def then raise exception 'Review integration secret allowlist'; end if;
  execute changed;
end $$;

alter table public.orders drop constraint if exists orders_xpag_state_check;
alter table public.orders add constraint orders_xpag_state_check check (xpag_state in ('confirmed','med','med_closed_merchant','med_closed_payer','checkout_refunded'));
create or replace function private.guard_xpag_payment_state()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.provider <> 'xpag' then return new; end if;
  if new.xpag_state is null then raise exception 'XPag payment state required'; end if;
  if tg_op = 'UPDATE' then
    if new.xpag_state is not distinct from old.xpag_state and new.xpag_raw_event_id is not distinct from old.xpag_raw_event_id then return new; end if;
    if old.xpag_state in ('med_closed_merchant','med_closed_payer','checkout_refunded') or (old.xpag_state = 'med' and new.xpag_state = 'confirmed') then return old; end if;
  end if;
  new.status := case when new.xpag_state = 'checkout_refunded' then 'refunded'::public.sale_status when new.xpag_state in ('confirmed','med_closed_merchant') then 'approved'::public.sale_status else 'chargeback'::public.sale_status end;
  return new;
end $$;
revoke all on function private.guard_xpag_payment_state() from public, anon, authenticated;
