-- Payt and Vega authenticate the integration by receiving their first webhook.
-- They must not start as disconnected, otherwise the webhook endpoint rejects
-- the very event that would establish the connection.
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
    (new.id, 'hotmart', 'Hotmart', 'disconnected', 'Webhook 2.0 e HOTTOK');
  return new;
end;
$$;

update public.integrations
set status = 'attention', detail = 'Aguardando o primeiro webhook'
where kind in ('payt', 'vega') and status = 'disconnected' and last_event_at is null;
