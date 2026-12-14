-- A Vega integration is only connected after its first authenticated webhook.
update public.integrations
set status = 'attention', detail = 'Aguardando o primeiro webhook'
where kind = 'vega' and last_event_at is null;
