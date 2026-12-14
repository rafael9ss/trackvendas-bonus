import { createClient } from "npm:@supabase/supabase-js@2.112.4";

/**
 * O Supabase entrega as chaves novas (sb_secret_/sb_publishable_) num JSON
 * {nome: chave}; as antigas (service_role/anon) deixam de funcionar no fim de
 * 2026. Usa a nova quando existe e cai para a antiga em projetos velhos.
 */
export function readKey(jsonName: string, ...legacyNames: string[]) {
  try {
    const keys = JSON.parse(Deno.env.get(jsonName) ?? "{}") as Record<string, string>;
    const key = keys.default ?? Object.values(keys)[0];
    if (key) return key;
  } catch { /* formato inesperado: usa as antigas */ }
  for (const name of legacyNames) { const key = Deno.env.get(name); if (key) return key; }
  return undefined;
}

export function adminClient() {
  const url = Deno.env.get("SUPABASE_URL");
  const key = readKey("SUPABASE_SECRET_KEYS", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Chave secreta do Supabase ausente nas Edge Functions");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export function userClient(req: Request) {
  const url = Deno.env.get("SUPABASE_URL");
  const key = readKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
  if (!url || !key) throw new Error("Configuração pública do Supabase ausente");
  return createClient(url, key, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
