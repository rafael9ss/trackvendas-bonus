-- Cached pre-profile clients still create accounts before calling clone. Bind
-- their fresh dashboard atomically, without ever duplicating a token.
create function public.clone_meta_profile_binding(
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
revoke all on function public.clone_meta_profile_binding(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.clone_meta_profile_binding(uuid,uuid,uuid,jsonb) to service_role;
