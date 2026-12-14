-- Reapply function text using UTF-8; no association or credential changes.
create or replace function private.guard_meta_profile_assignment() returns trigger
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

create or replace function public.read_meta_profile_secret(p_profile_id uuid) returns text
language sql security definer set search_path = '' stable as $$
  select v.decrypted_secret from public.meta_profile_secrets s
  join vault.decrypted_secrets v on v.id=s.vault_secret_id where s.profile_id=p_profile_id;
$$;

create or replace function public.save_meta_profile_secret(p_profile_id uuid,p_value text,p_expires_at timestamptz default null)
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

create or replace function public.consume_meta_oauth_state(p_state_hash text) returns setof public.meta_oauth_states
language sql security definer set search_path = '' as $$
  delete from public.meta_oauth_states where state_hash=p_state_hash returning *;
$$;

create or replace function public.bind_meta_profile(p_owner_id uuid,p_project_id uuid,p_profile_id uuid)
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

create or replace function public.create_project_with_meta(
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

create or replace function public.move_meta_integration(p_owner_id uuid,p_source_id uuid,p_destination_id uuid)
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

create or replace function public.clone_meta_profile_binding(
  p_owner_id uuid,p_destination_id uuid,p_profile_id uuid,p_accounts jsonb
) returns void language plpgsql security definer set search_path = '' as $$
declare destination public.projects; profile public.meta_profiles;
begin
  select * into destination from public.projects where id=p_destination_id and owner_id=p_owner_id for update;
  select * into profile from public.meta_profiles where id=p_profile_id and owner_id=p_owner_id for share;
  if destination.id is null or profile.id is null then raise exception 'Dashboard ou perfil não encontrado'; end if;
  if destination.meta_profile_id is not null or
     exists(select 1 from public.integration_secrets where project_id=p_destination_id and kind='meta') or
     exists(select 1 from public.meta_insights_daily where project_id=p_destination_id) or
     exists(select 1 from public.meta_metric_snapshots where project_id=p_destination_id) or
     exists(select 1 from public.meta_budget_change_snapshots where project_id=p_destination_id) or
     exists(select 1 from public.sync_runs where project_id=p_destination_id and integration_kind='meta') or
     exists(select 1 from public.integrations where project_id=p_destination_id and kind='meta' and status='connected') then
    raise exception 'O destino já possui uma conexão ou histórico Meta';
  end if;
  if jsonb_typeof(p_accounts)<>'array' or jsonb_array_length(p_accounts) not between 1 and 100 then
    raise exception 'Selecione contas disponíveis neste perfil';
  end if;
  if profile.status<>'connected' or profile.expires_at<=now() or profile.data_access_expires_at<=now() or
    not exists(select 1 from public.meta_profile_secrets where profile_id=p_profile_id) then
    raise exception 'Renove a autorização deste perfil';
  end if;
  if exists(select 1 from public.ad_accounts a where a.project_id=p_destination_id and
    not exists(select 1 from jsonb_array_elements(p_accounts) x where x->>'externalId'=a.external_id)) then
    raise exception 'O destino possui contas não selecionadas neste perfil';
  end if;
  insert into public.ad_accounts(project_id,external_id,name,currency,timezone,active)
    select p_destination_id,x->>'externalId',x->>'name',x->>'currency',x->>'timezone',coalesce((x->>'metaActive')::boolean,true)
    from jsonb_array_elements(p_accounts) x
    on conflict(project_id,external_id) do update set name=excluded.name,currency=excluded.currency,timezone=excluded.timezone;
  update public.projects set meta_profile_id=p_profile_id where id=p_destination_id;
  update public.integrations set status='connected',detail='Perfil Meta salvo conectado',
    config=jsonb_build_object('account_ids',(select jsonb_agg(x->>'externalId') from jsonb_array_elements(p_accounts) x))
    where project_id=p_destination_id and kind='meta';
end;
$$;

create or replace function public.save_authorized_meta_profile(
  p_owner_id uuid,p_profile_id uuid,p_identity jsonb,p_token text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare selected_profile public.meta_profiles; saved_id uuid;
  meta_id text := nullif(p_identity->>'meta_user_id','');
  meta_app text := nullif(p_identity->>'app_id','');
begin
  if p_owner_id is null or meta_id is null or meta_app is null or nullif(trim(p_token),'') is null then
    raise exception 'Identidade ou autorização inválida';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_owner_id::text || ':' || meta_app || ':' || meta_id,0));
  if p_profile_id is not null then
    select * into selected_profile from public.meta_profiles where id=p_profile_id and owner_id=p_owner_id for update;
    if not found then raise exception 'Perfil não encontrado'; end if;
    if selected_profile.meta_user_id is not null and
      (selected_profile.meta_user_id is distinct from meta_id or selected_profile.app_id is distinct from meta_app) then
      raise exception 'A identidade retornada é diferente do perfil selecionado';
    end if;
  else
    select * into selected_profile from public.meta_profiles where owner_id=p_owner_id and app_id=meta_app and meta_user_id=meta_id
      order by created_at,id limit 1 for update;
  end if;
  saved_id := selected_profile.id;
  if saved_id is null then
    insert into public.meta_profiles(owner_id,name,meta_user_id,app_id,status)
      values(p_owner_id,left(coalesce(nullif(p_identity->>'name',''),'Perfil Meta'),160),meta_id,meta_app,'attention')
      returning id into saved_id;
  end if;
  perform public.save_meta_profile_secret(saved_id,p_token,(p_identity->>'expires_at')::timestamptz);
  update public.meta_profiles set name=left(coalesce(nullif(p_identity->>'name',''),name),160),
    meta_user_id=meta_id,app_id=meta_app,status='connected',
    expires_at=(p_identity->>'expires_at')::timestamptz,
    data_access_expires_at=(p_identity->>'data_access_expires_at')::timestamptz,
    last_validated_at=coalesce((p_identity->>'last_validated_at')::timestamptz,now()),updated_at=now()
    where id=saved_id;
  return saved_id;
end;
$$;

update public.meta_profiles m set name='Perfil atual — ' || (select min(p.name) from public.projects p where p.meta_profile_id=m.id) where m.meta_user_id is null and m.name like 'Perfil atual %' and exists(select 1 from public.projects p where p.meta_profile_id=m.id);
