import { supabase } from "./supabase";

export interface MetaProfile {
  id: string;
  name: string;
  status: string;
  expires_at: string | null;
  data_access_expires_at?: string | null;
  meta_user_id?: string | null;
  legacy?: boolean;
  authorization_method?: "oauth" | "token";
  dashboards: Array<{ id: string; name: string }>;
}

export interface MetaProfileAccount {
  externalId: string;
  name: string;
  currency: string;
  timezone: string;
  metaActive: boolean;
}

export async function metaProfileRequest<T>(body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error("Conecte o Supabase para autorizar um perfil Facebook.");
  const { data, error } = await supabase.functions.invoke("meta-connect", { body });
  if (error || data?.ok === false || data?.error) {
    let message = typeof data?.error === "string" ? data.error : "Não foi possível concluir a operação Meta. Tente novamente.";
    if (error && "context" in error && error.context instanceof Response) {
      const response = await error.context.clone().json().catch(() => null);
      if (typeof response?.error === "string") message = response.error;
    }
    throw new Error(message);
  }
  return data as T;
}

export function metaProfileStatus(profile: MetaProfile): string {
  if ([profile.expires_at, profile.data_access_expires_at].some((expiry) => expiry && new Date(expiry).getTime() <= Date.now())) return "Autorização expirada";
  if (profile.legacy || profile.meta_user_id === null || profile.status === "pending_verification") return "Pendente de verificação";
  return profile.status === "connected" || profile.status === "active" ? "Autorização salva" : "Renovação necessária";
}

export function takeMetaCallback(): { status: string; profileId: string | null; message?: string } | null {
  const url = new URL(window.location.href);
  const status = url.searchParams.get("meta");
  if (!status) return null;
  const profileId = url.searchParams.get("profile");
  const rawMessage = url.searchParams.get("message");
  // Backend callback messages contain user-facing explanations, never token data.
  const message = rawMessage && rawMessage.length <= 300 && !/https?:|access_token|eyJ|EAA[A-Za-z0-9]|[A-Za-z0-9_-]{48,}/i.test(rawMessage) ? rawMessage : undefined;
  for (const key of ["meta", "profile", "message"]) url.searchParams.delete(key);
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  return { status, profileId, ...(message ? { message } : {}) };
}
