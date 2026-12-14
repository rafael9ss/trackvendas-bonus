-- O que faltava para instalar do zero num projeto novo do Supabase.

-- Tokens do conector MCP (Integrações → Claude Code / MCP). Só o hash é guardado.
create table if not exists public.mcp_tokens (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  label text not null default 'Claude Code' check (char_length(label) between 1 and 80),
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index if not exists mcp_tokens_owner_id_idx on public.mcp_tokens(owner_id);
alter table public.mcp_tokens enable row level security;
-- sem policy de propósito: só as Edge Functions leem e escrevem

-- O dono do painel é o usuário MAIS ANTIGO do projeto. Se o cadastro público
-- ficar aberto por engano, quem se cadastrar depois não consegue criar nada.
create or replace function public.is_panel_owner(p_user_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_user_id is not null and p_user_id = (
    select u.id from auth.users u
     where coalesce(to_jsonb(u)->>'is_anonymous', 'false') <> 'true'
     order by u.created_at, u.id limit 1
  );
$$;
revoke all on function public.is_panel_owner(uuid) from public, anon, authenticated;
grant execute on function public.is_panel_owner(uuid) to service_role;

create or replace function private.guard_project_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_panel_owner(new.owner_id) then
    raise exception 'Este usuário não tem acesso a este painel' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_project_owner() from public, anon, authenticated;
drop trigger if exists projects_guard_owner on public.projects;
create trigger projects_guard_owner before insert or update of owner_id on public.projects
  for each row execute function private.guard_project_owner();

-- O rastreamento começava só no dia seguinte, e o primeiro teste parecia quebrado.
alter table public.projects alter column tracking_start_at set default now();

-- Projetos novos podem vir sem as permissões automáticas do Supabase, então tudo
-- fica explícito: nada para visitantes, tudo para as Edge Functions.
revoke all on all tables in schema public from anon;
revoke all on public.mcp_tokens, public.meta_profile_secrets, public.integration_secrets, public.meta_oauth_states from authenticated;
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
