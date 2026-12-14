-- OAuth tokens are encrypted by Supabase Vault. The tables below retain only
-- a Vault secret reference and are deliberately unavailable to browser roles.
create table public.integration_secrets (
  project_id uuid not null references public.projects(id) on delete cascade,
  kind text not null check (kind in ('meta', 'pixel')),
  vault_secret_id uuid not null,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (project_id, kind)
);

create table public.meta_oauth_states (
  state_hash text primary key check (char_length(state_hash) = 64),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index meta_oauth_states_expires_at_idx on public.meta_oauth_states(expires_at);

alter table public.integration_secrets enable row level security;
alter table public.meta_oauth_states enable row level security;

-- No policies: neither authenticated nor anon clients can query these tables.
revoke all on public.integration_secrets, public.meta_oauth_states from anon, authenticated;
grant select, insert, update, delete on public.integration_secrets, public.meta_oauth_states to service_role;

create function public.save_integration_secret(
  p_project_id uuid,
  p_kind text,
  p_value text,
  p_expires_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing_secret_id uuid;
  saved_secret_id uuid;
begin
  if p_kind not in ('meta', 'pixel') or char_length(trim(p_value)) = 0 then
    raise exception 'Tipo ou valor de credencial inválido';
  end if;

  select vault_secret_id into existing_secret_id
  from public.integration_secrets
  where project_id = p_project_id and kind = p_kind;

  if existing_secret_id is null then
    select vault.create_secret(
      p_value,
      'trackvendas_' || p_kind || '_' || replace(p_project_id::text, '-', ''),
      'TrackVendas backend credential'
    ) into saved_secret_id;
    insert into public.integration_secrets(project_id, kind, vault_secret_id, expires_at)
    values (p_project_id, p_kind, saved_secret_id, p_expires_at);
  else
    perform vault.update_secret(
      existing_secret_id,
      p_value,
      'trackvendas_' || p_kind || '_' || replace(p_project_id::text, '-', ''),
      'TrackVendas backend credential'
    );
    update public.integration_secrets
    set expires_at = p_expires_at, updated_at = now()
    where project_id = p_project_id and kind = p_kind;
    saved_secret_id := existing_secret_id;
  end if;
  return saved_secret_id;
end;
$$;

create function public.read_integration_secret(p_project_id uuid, p_kind text)
returns text
language sql
security definer
set search_path = ''
stable
as $$
  select v.decrypted_secret
  from public.integration_secrets s
  join vault.decrypted_secrets v on v.id = s.vault_secret_id
  where s.project_id = p_project_id and s.kind = p_kind
  limit 1
$$;

create function public.delete_integration_secret(p_project_id uuid, p_kind text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare secret_id uuid;
begin
  select vault_secret_id into secret_id
  from public.integration_secrets
  where project_id = p_project_id and kind = p_kind;
  delete from public.integration_secrets where project_id = p_project_id and kind = p_kind;
  if secret_id is not null then
    delete from vault.secrets where id = secret_id;
  end if;
end;
$$;

revoke all on function public.save_integration_secret(uuid, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.read_integration_secret(uuid, text) from public, anon, authenticated;
revoke all on function public.delete_integration_secret(uuid, text) from public, anon, authenticated;
grant execute on function public.save_integration_secret(uuid, text, text, timestamptz) to service_role;
grant execute on function public.read_integration_secret(uuid, text) to service_role;
grant execute on function public.delete_integration_secret(uuid, text) to service_role;

create or replace function private.bootstrap_project()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.integrations (project_id, kind, name, detail) values
    (new.id, 'meta', 'Meta Ads', 'Conecte uma vez e descubra suas contas automaticamente'),
    (new.id, 'pixel', 'Pixel + CAPI', 'Informe apenas o Pixel ID e token CAPI'),
    (new.id, 'payt', 'Payt', 'Postback V1'),
    (new.id, 'vega', 'Vega Checkout', 'Webhooks 1.0'),
    (new.id, 'wiapy', 'Wiapy', 'Authorization obrigatório'),
    (new.id, 'hotmart', 'Hotmart', 'Webhook 2.0 e HOTTOK');
  return new;
end;
$$;

update public.integrations
set detail = 'Conecte uma vez e descubra suas contas automaticamente'
where kind = 'meta' and status = 'disconnected';
