import type { SupabaseClient } from "npm:@supabase/supabase-js@2.112.4";
import { fetchMetaPages } from "./meta-insights.ts";
import { metaGraphVersion, metaJson } from "./meta-oauth.ts";

export type MetaProfile = { id: string; owner_id: string; name: string; meta_user_id: string | null; app_id: string | null; status: string; expires_at: string | null; data_access_expires_at: string | null; last_validated_at: string | null; authorization_method?: "oauth" | "token" };
export async function ownedMetaProfile(admin: SupabaseClient, id: string, ownerId: string): Promise<MetaProfile> {
  const { data, error } = await admin.from("meta_profiles").select("id,owner_id,name,meta_user_id,app_id,status,expires_at,data_access_expires_at,last_validated_at,authorization_method").eq("id", id).eq("owner_id", ownerId).maybeSingle();
  if (error || !data) throw new Error("Perfil Meta não encontrado.");
  return data as MetaProfile;
}
export async function readMetaProfileToken(admin: SupabaseClient, profileId: string) {
  const { data, error } = await admin.rpc("read_meta_profile_secret", { p_profile_id: profileId });
  if (error || typeof data !== "string" || !data) throw new Error("Renove a autorização deste perfil Meta.");
  return data;
}
export async function identifyMetaToken(token: string) {
  const appId = Deno.env.get("META_APP_ID");
  const appSecret = Deno.env.get("META_APP_SECRET");
  if (!appId || !appSecret) throw new Error("O aplicativo Meta não está configurado.");
  const { data } = await metaJson<{ data?: { app_id?: string; user_id?: string } }>(`https://graph.facebook.com/${metaGraphVersion()}/debug_token?${new URLSearchParams({ input_token: token, access_token: `${appId}|${appSecret}` })}`);
  // Debugging with our application credential can prove identity even after token expiry.
  if (data?.app_id !== appId || !data.user_id) throw new Error("Não foi possível confirmar a identidade da autorização anterior.");
  return { meta_user_id: data.user_id, app_id: appId };
}
export async function validateMetaToken(token: string, method: "oauth" | "token" = "oauth") {
  const appId = Deno.env.get("META_APP_ID");
  const appSecret = Deno.env.get("META_APP_SECRET");
  if (method === "oauth" && (!appId || !appSecret)) throw new Error("O aplicativo Meta não está configurado.");
  const params = new URLSearchParams({ input_token: token, access_token: method === "token" ? token : `${appId}|${appSecret}` });
  const [identity, debug] = await Promise.all([
    metaJson<{ id?: string; name?: string }>(`https://graph.facebook.com/${metaGraphVersion()}/me?${new URLSearchParams({ fields: "id,name", access_token: token })}`),
    metaJson<{ data?: { app_id?: string; user_id?: string; type?: string; is_valid?: boolean; scopes?: string[]; expires_at?: number; data_access_expires_at?: number } }>(`https://graph.facebook.com/${metaGraphVersion()}/debug_token?${params}`),
  ]);
  const data = debug.data;
  if (method === "token" && !["USER", "SYSTEM_USER"].includes(data?.type ?? "")) throw new Error("Use um token de usuário com acesso às contas de anúncios.");
  if (!identity.id || !data?.is_valid || !data.app_id || (method === "oauth" && data.app_id !== appId) || data.user_id !== identity.id || !["ads_read", "ads_management"].every((scope) => data.scopes?.includes(scope))) throw new Error("Autorize a leitura e o gerenciamento de anúncios no aplicativo Meta.");
  const iso = (seconds?: number) => seconds && seconds > 0 ? new Date(seconds * 1000).toISOString() : null;
  if ([data.expires_at, data.data_access_expires_at].some((value) => value && value > 0 && value * 1000 <= Date.now())) throw new Error("A autorização Meta expirou.");
  return { name: identity.name || `Perfil ${identity.id}`, meta_user_id: identity.id, app_id: data.app_id, expires_at: iso(data.expires_at), data_access_expires_at: iso(data.data_access_expires_at), last_validated_at: new Date().toISOString(), status: "connected" };
}
export async function listMetaProfileAccounts(token: string) {
  const rows = await fetchMetaPages<{ id?: string; account_id?: string; name?: string; currency?: string; timezone_name?: string; account_status?: number }>(`https://graph.facebook.com/${metaGraphVersion()}/me/adaccounts?${new URLSearchParams({ fields: "id,account_id,name,account_status,currency,timezone_name", limit: "200", access_token: token })}`);
  return rows.flatMap((row) => {
    const externalId = String(row.account_id ?? row.id ?? "").replace(/^act_/, "");
    return externalId ? [{ externalId, name: row.name || `Conta ${externalId}`, currency: row.currency || "", timezone: row.timezone_name || "America/Sao_Paulo", metaActive: row.account_status === undefined || row.account_status === 1 }] : [];
  });
}
