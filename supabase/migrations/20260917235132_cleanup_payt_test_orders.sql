-- The Payt "Testar URL" payload is marked with `test: true`. Older webhook
-- versions persisted those simulated purchases as approved orders.
delete from public.orders as o
using public.raw_webhook_events as r
where r.project_id = o.project_id
  and r.provider = o.provider
  and r.payload ->> 'transaction_id' = o.external_id
  and r.provider = 'payt'
  and r.payload ->> 'test' = 'true';
