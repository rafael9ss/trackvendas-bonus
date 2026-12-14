-- Reusable Meta identities. Browser roles can read metadata, never credentials.
create table public.meta_profiles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 160),
  meta_user_id text,
  app_id text,
  status text not null default 'connected' check (status in ('connected','attention')),
  expires_at timestamptz,
  data_access_expires_at timestamptz,
  last_validated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  unique (owner_id, app_id, meta_user_id)
);
alter table public.meta_profiles enable row level security;
revoke all on public.meta_profiles from anon, authenticated;
grant select on public.meta_profiles to authenticated;
grant all on public.meta_profiles to service_role;
create policy "owners read meta profiles" on public.meta_profiles for select to authenticated
  using (owner_id = (select auth.uid()));

create table public.meta_profile_secrets (
  profile_id uuid primary key references public.meta_profiles(id) on delete cascade,
  vault_secret_id uuid not null,
  updated_at timestamptz not null default now()
);
alter table public.meta_profile_secrets enable row level security;
revoke all on public.meta_profile_secrets from public, anon, authenticated;
grant all on public.meta_profile_secrets to service_role;

alter table public.projects add column meta_profile_id uuid;
alter table public.projects add constraint projects_meta_profile_owner_fk
  foreign key (meta_profile_id,owner_id) references public.meta_profiles(id,owner_id);
create index projects_meta_profile_idx on public.projects(meta_profile_id);

-- Only trusted backend operations can establish/change the association.
create function private.guard_meta_profile_assignment() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user not in ('postgres','service_role','supabase_admin') then
    if (tg_op = 'INSERT' and new.meta_profile_id is not null) or
       (tg_op = 'UPDATE' and new.meta_profile_id is distinct from old.meta_profile_id) then
      raise exception 'Use a conexão Meta para selecionar o perfil do dashboard';
    end if;
  end if;
  return new;
end;
$$;
create trigger guard_meta_profile_assignment before insert or update on public.projects
  for each row execute function private.guard_meta_profile_assignment();

create function public.read_meta_profile_secret(p_profile_id uuid) returns text
language sql security definer set search_path = '' stable as $$
  select v.decrypted_secret from public.meta_profile_secrets s
  join vault.decrypted_secrets v on v.id=s.vault_secret_id where s.profile_id=p_profile_id;
$$;
create function public.save_meta_profile_secret(p_profile_id uuid,p_value text,p_expires_at timestamptz default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare secret_id uuid;
begin
  perform 1 from public.meta_profiles where id=p_profile_id for update;
  if not found or nullif(trim(p_value),'') is null then raise exception 'Perfil ou credencial inválidos'; end if;
  select vault_secret_id into secret_id from public.meta_profile_secrets where profile_id=p_profile_id;
  if secret_id is null then
    secret_id := vault.create_secret(p_value,'trackvendas_meta_profile_' || replace(p_profile_id::text,'-',''),'Meta profile credential');
    insert into public.meta_profile_secrets(profile_id,vault_secret_id) values(p_profile_id,secret_id);
  else
    perform vault.update_secret(secret_id,p_value);
    update public.meta_profile_secrets set updated_at=now() where profile_id=p_profile_id;
  end if;
  update public.meta_profiles set expires_at=p_expires_at,updated_at=now() where id=p_profile_id;
  return secret_id;
end;
$$;
revoke all on function public.read_meta_profile_secret(uuid),
  public.save_meta_profile_secret(uuid,text,timestamptz) from public,anon,authenticated;
grant execute on function public.read_meta_profile_secret(uuid),
  public.save_meta_profile_secret(uuid,text,timestamptz) to service_role;

-- Preserve legacy secrets for compatibility while old Edge versions are replaced.
-- Equality is computed from decrypted bytes inside the database, never returned.
do $$
declare credential record; profile_id uuid;
begin
  for credential in
    select p.owner_id, min(p.name) as dashboard_name, min(s.expires_at) as expires_at,
      encode(extensions.digest(v.decrypted_secret,'sha256'),'hex') as fingerprint,
      array_agg(p.id) as project_ids, min(v.decrypted_secret) as token
    from public.integration_secrets s join public.projects p on p.id=s.project_id
    join vault.decrypted_secrets v on v.id=s.vault_secret_id
    where s.kind='meta' and nullif(v.decrypted_secret,'') is not null
    group by p.owner_id,encode(extensions.digest(v.decrypted_secret,'sha256'),'hex')
  loop
    insert into public.meta_profiles(owner_id,name,expires_at,status)
      values(credential.owner_id,'Perfil atual — ' || credential.dashboard_name,credential.expires_at,
        case when credential.expires_at<=now() then 'attention' else 'connected' end)
      returning id into profile_id;
    perform public.save_meta_profile_secret(profile_id,credential.token,credential.expires_at);
    update public.projects set meta_profile_id=profile_id where id=any(credential.project_ids);
  end loop;
end;
$$;

alter table public.meta_oauth_states alter column project_id drop not null;
alter table public.meta_oauth_states add column profile_id uuid references public.meta_profiles(id) on delete cascade;
alter table public.meta_oauth_states add column intent text not null default 'create' check(intent in ('create','renew'));
alter table public.meta_oauth_states add column return_to text not null default '/integracoes'
  check(return_to in ('/onboarding','/integracoes'));
create function public.consume_meta_oauth_state(p_state_hash text) returns setof public.meta_oauth_states
language sql security definer set search_path = '' as $$
  delete from public.meta_oauth_states where state_hash=p_state_hash returning *;
$$;
revoke all on function public.consume_meta_oauth_state(text) from public,anon,authenticated;
grant execute on function public.consume_meta_oauth_state(text) to service_role;

create function public.bind_meta_profile(p_owner_id uuid,p_project_id uuid,p_profile_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare project public.projects; profile public.meta_profiles;
begin
  select * into project from public.projects where id=p_project_id and owner_id=p_owner_id for update;
  if not found then raise exception 'Dashboard não encontrado'; end if;
  select * into profile from public.meta_profiles where id=p_profile_id and owner_id=p_owner_id for share;
  if not found then raise exception 'Perfil não encontrado'; end if;
  if project.meta_profile_id is not null and project.meta_profile_id<>p_profile_id then
    raise exception 'Para utilizar outro perfil, crie outro dashboard';
  end if;
  if project.meta_profile_id is null and (exists(select 1 from public.integration_secrets where project_id=p_project_id and kind='meta')
    or exists(select 1 from public.ad_accounts where project_id=p_project_id)) then
    raise exception 'A conexão existente precisa ser migrada antes de selecionar um perfil';
  end if;
  if profile.status<>'connected' or profile.expires_at<=now() or profile.data_access_expires_at<=now()
    or not exists(select 1 from public.meta_profile_secrets where profile_id=p_profile_id) then
    raise exception 'Renove a autorização do perfil antes de continuar';
  end if;
  update public.projects set meta_profile_id=p_profile_id where id=p_project_id;
  update public.integrations set status='connected',detail='Perfil Meta conectado',updated_at=now()
    where project_id=p_project_id and kind='meta';
end;
$$;

create function public.create_project_with_meta(
  p_owner_id uuid,p_name text,p_slug text,p_profile_id uuid,p_accounts jsonb,p_provider text,
  p_tracking_domains text[],p_checkout_domains text[]
) returns uuid language plpgsql security definer set search_path = '' as $$
declare new_project_id uuid; profile public.meta_profiles;
begin
  if p_provider not in ('payt','vega','wiapy','hotmart','mundipay') then raise exception 'Plataforma inválida'; end if;
  if jsonb_typeof(p_accounts)<>'array' or jsonb_array_length(p_accounts)>100 then raise exception 'Contas inválidas'; end if;
  if p_profile_id is null and jsonb_array_length(p_accounts)>0 then raise exception 'Escolha o perfil Meta'; end if;
  if p_profile_id is not null then
    select * into profile from public.meta_profiles where id=p_profile_id and owner_id=p_owner_id for share;
    if not found then raise exception 'Perfil não encontrado'; end if;
    if profile.status<>'connected' or profile.expires_at<=now() or profile.data_access_expires_at<=now()
      or not exists(select 1 from public.meta_profile_secrets where profile_id=p_profile_id) then
      raise exception 'Renove a autorização do perfil antes de criar o dashboard';
    end if;
  end if;
  insert into public.projects(owner_id,name,slug,meta_profile_id,tracking_domains,checkout_domains)
    values(p_owner_id,p_name,p_slug,p_profile_id,coalesce(p_tracking_domains,'{}'),coalesce(p_checkout_domains,'{}'))
    returning id into new_project_id;
  insert into public.ad_accounts(project_id,external_id,name,currency,timezone,active)
    select new_project_id,coalesce(a->>'external_id',a->>'externalId'),a->>'name',a->>'currency',
      coalesce(a->>'timezone','America/Sao_Paulo'),coalesce((a->>'active')::boolean,(a->>'metaActive')::boolean,true)
    from jsonb_array_elements(p_accounts) a;
  update public.integrations set status=case when p_profile_id is null then 'disconnected'::public.integration_status
      else 'connected'::public.integration_status end,
    config=jsonb_build_object('account_ids',coalesce((select jsonb_agg(external_id) from public.ad_accounts where project_id=new_project_id),'[]'::jsonb)),
    detail=case when p_profile_id is null then 'Selecione um perfil Meta' else 'Perfil Meta conectado' end
    where project_id=new_project_id and kind='meta';
  update public.integrations set status='attention' where project_id=new_project_id and kind=p_provider;
  return new_project_id;
end;
$$;
revoke all on function public.bind_meta_profile(uuid,uuid,uuid),
  public.create_project_with_meta(uuid,text,text,uuid,jsonb,text,text[],text[]) from public,anon,authenticated;
grant execute on function public.bind_meta_profile(uuid,uuid,uuid),
  public.create_project_with_meta(uuid,text,text,uuid,jsonb,text,text[],text[]) to service_role;

-- Meta moves are atomic and transfer associations, never shared credentials.
create function public.move_meta_integration(p_owner_id uuid,p_source_id uuid,p_destination_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare source_project public.projects; destination_project public.projects;
  source_integration public.integrations; destination_integration public.integrations;
begin
  if p_source_id=p_destination_id then raise exception 'Escolha outro dashboard'; end if;
  perform id from public.projects where id in (p_source_id,p_destination_id) order by id for update;
  select * into source_project from public.projects where id=p_source_id and owner_id=p_owner_id;
  select * into destination_project from public.projects where id=p_destination_id and owner_id=p_owner_id;
  if source_project.id is null or destination_project.id is null then raise exception 'Dashboard não encontrado'; end if;
  if source_project.meta_profile_id is null then raise exception 'Migre o perfil de origem antes de transferir a Meta'; end if;
  if destination_project.meta_profile_id is not null and destination_project.meta_profile_id<>source_project.meta_profile_id then
    raise exception 'O destino utiliza outro perfil Meta';
  end if;
  select * into source_integration from public.integrations where project_id=p_source_id and kind='meta' for update;
  select * into destination_integration from public.integrations where project_id=p_destination_id and kind='meta' for update;
  if source_integration.id is null or destination_integration.id is null or destination_integration.status<>'disconnected' then
    raise exception 'O destino já possui uma conexão Meta configurada';
  end if;
  if destination_project.meta_profile_id is null and exists(select 1 from public.integration_secrets where project_id=p_destination_id and kind='meta') then
    raise exception 'O destino possui uma credencial Meta legada';
  end if;
  if exists(select 1 from public.ad_accounts a join public.ad_accounts b using(external_id)
    where a.project_id=p_source_id and b.project_id=p_destination_id) then
    raise exception 'O destino já possui uma conta Meta com o mesmo ID';
  end if;
  if exists(select 1 from public.meta_insights_daily a join public.meta_insights_daily b
    on a.insight_date=b.insight_date and a.level=b.level and a.external_id=b.external_id
    where a.project_id=p_source_id and b.project_id=p_destination_id) then
    raise exception 'O destino já possui métricas Meta para uma das entidades';
  end if;
  update public.projects set meta_profile_id=source_project.meta_profile_id where id=p_destination_id;
  update public.meta_insights_daily set project_id=p_destination_id where project_id=p_source_id;
  update public.ad_accounts set project_id=p_destination_id where project_id=p_source_id;
  update public.meta_metric_snapshots set project_id=p_destination_id where project_id=p_source_id;
  update public.meta_budget_change_snapshots set project_id=p_destination_id where project_id=p_source_id;
  update public.sync_runs set project_id=p_destination_id where project_id=p_source_id and integration_kind='meta';
  update public.integrations set status=source_integration.status,detail=source_integration.detail,
    config=source_integration.config,last_event_at=source_integration.last_event_at where id=destination_integration.id;
  update public.integrations set status='disconnected',detail='Meta transferida para ' || destination_project.name,
    config='{}'::jsonb where id=source_integration.id;
end;
$$;
revoke all on function public.move_meta_integration(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.move_meta_integration(uuid,uuid,uuid) to service_role;
