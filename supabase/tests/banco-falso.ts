/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Postgres em memória com o mínimo do Supabase (login, papéis, cofre, cron e
 * pg_net) para as migrações rodarem sem Docker e sem conta.
 */
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

const SUPABASE = `
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth; create schema extensions; create schema vault; create schema cron; create schema net;
  create extension pgcrypto with schema extensions;
  grant usage on schema public, auth, extensions to anon, authenticated, service_role;
  create table auth.users (id uuid primary key, email text, is_anonymous boolean default false, created_at timestamptz default clock_timestamp());
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.sub', true), '')::uuid $$;
  create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, description text default '', secret text);
  create view vault.decrypted_secrets as select id, name, description, secret as decrypted_secret from vault.secrets;
  create function vault.create_secret(new_secret text, new_name text default null, new_description text default '') returns uuid language sql as
    $$ insert into vault.secrets (secret, name, description) values (new_secret, new_name, new_description) returning id $$;
  create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null) returns void language sql as
    $$ update vault.secrets set secret = coalesce(new_secret, secret) where id = secret_id $$;
  create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text, active boolean default true);
  create function cron.schedule(job_name text, schedule text, command text) returns bigint language sql as
    $$ insert into cron.job (jobname, schedule, command) values ($1, $2, $3) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning jobid $$;
  create function cron.unschedule(id bigint) returns boolean language sql as $$ delete from cron.job where jobid = $1 returning true $$;
  create function cron.unschedule(nome text) returns boolean language sql as $$ delete from cron.job where jobname = $1 returning true $$;
`;
const PERMISSOES_AUTOMATICAS = `
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`;
const SEM_EXTENSAO = /^\s*(create|drop) extension if (not )?exists (pg_cron|pg_net|supabase_vault|pgcrypto)[^;]*;/gim;

export async function bancoFalso(permissoesAutomaticas = true) {
  const pg = await PGlite.create({ extensions: { pgcrypto } });
  await pg.exec(SUPABASE);
  await pg.exec("set search_path = \"$user\", public, extensions");
  if (permissoesAutomaticas) await pg.exec(PERMISSOES_AUTOMATICAS);
  return {
    pg,
    exec: (sql: string) => pg.exec(sql.replace(SEM_EXTENSAO, "")),
    query: (sql: string, values?: unknown[]) => pg.query<any>(sql, values),
    async como<T>(papel: "anon" | "authenticated" | "service_role", usuario: string, rodar: () => Promise<T>): Promise<T> {
      await pg.query("select set_config('request.jwt.sub', $1, false)", [usuario]);
      await pg.exec(`set role ${papel}`);
      try {
        return await rodar();
      } finally {
        await pg.exec("reset role");
      }
    },
  };
}
