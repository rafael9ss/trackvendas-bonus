-- The dashboard webhook token is a temporary credential for MundiPay
-- while the provider's signature contract is undocumented.
alter table public.products drop constraint if exists products_provider_check;
alter table public.products add constraint products_provider_check
  check (provider in ('payt', 'vega', 'wiapy', 'hotmart', 'mundipay'));

alter table public.orders drop constraint if exists orders_provider_check;
alter table public.orders add constraint orders_provider_check
  check (provider in ('payt', 'vega', 'wiapy', 'hotmart', 'mundipay'));

alter table public.integrations drop constraint if exists integrations_kind_check;
alter table public.integrations add constraint integrations_kind_check
  check (kind in ('meta', 'pixel', 'payt', 'vega', 'wiapy', 'hotmart', 'mundipay'));

create or replace function private.bootstrap_project()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.integrations (project_id, kind, name, status, detail) values
    (new.id, 'meta', 'Meta Ads', 'disconnected', 'Conecte uma vez e descubra suas contas automaticamente'),
    (new.id, 'pixel', 'Pixel + CAPI', 'disconnected', 'Informe apenas o Pixel ID e token CAPI'),
    (new.id, 'payt', 'Payt', 'attention', 'Aguardando o primeiro webhook'),
    (new.id, 'vega', 'Vega Checkout', 'attention', 'Aguardando o primeiro webhook'),
    (new.id, 'wiapy', 'Wiapy', 'disconnected', 'Authorization obrigatório'),
    (new.id, 'hotmart', 'Hotmart', 'disconnected', 'Webhook 2.0 e HOTTOK'),
    (new.id, 'mundipay', 'MundiPay', 'attention', 'Aguardando o primeiro webhook');
  return new;
end;
$$;

insert into public.integrations (project_id, kind, name, status, detail)
select id, 'mundipay', 'MundiPay', 'attention', 'Aguardando o primeiro webhook'
from public.projects
on conflict (project_id, kind) do nothing;
