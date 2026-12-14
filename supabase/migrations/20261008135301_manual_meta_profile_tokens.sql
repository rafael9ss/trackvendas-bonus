alter table public.meta_profiles add column authorization_method text not null default 'oauth' check (authorization_method in ('oauth','token'));

create or replace function public.save_authorized_meta_profile(
  p_owner_id uuid,p_profile_id uuid,p_identity jsonb,p_token text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare selected_profile public.meta_profiles; saved_id uuid;
  meta_id text := nullif(p_identity->>'meta_user_id','');
  meta_app text := nullif(p_identity->>'app_id','');
begin
  if coalesce(p_identity->>'authorization_method','oauth') not in ('oauth','token') then raise exception 'Método de autorização inválido'; end if;
  if p_owner_id is null or meta_id is null or meta_app is null or nullif(trim(p_token),'') is null then
    raise exception 'Identidade ou autorização inválida';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_owner_id::text || ':' || meta_app || ':' || meta_id,0));
  if p_profile_id is not null then
    select * into selected_profile from public.meta_profiles where id=p_profile_id and owner_id=p_owner_id for update;
    if not found then raise exception 'Perfil não encontrado'; end if;
    if p_identity->>'authorization_method'='token' and selected_profile.meta_user_id is null then
      raise exception 'A identidade anterior precisa ser verificada antes de renovar por token';
    end if;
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
    authorization_method=coalesce(p_identity->>'authorization_method','oauth'),
    expires_at=(p_identity->>'expires_at')::timestamptz,
    data_access_expires_at=(p_identity->>'data_access_expires_at')::timestamptz,
    last_validated_at=coalesce((p_identity->>'last_validated_at')::timestamptz,now()),updated_at=now()
    where id=saved_id;
  return saved_id;
end;
$$;
revoke all on function public.save_authorized_meta_profile(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.save_authorized_meta_profile(uuid,uuid,jsonb,text) to service_role;
