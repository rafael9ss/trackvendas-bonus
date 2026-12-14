import type { SupabaseClient } from "npm:@supabase/supabase-js@2.112.4";

export async function getIntegrationSecret(admin: SupabaseClient, projectId: string, kind: "meta" | "pixel" | "xpag") {
  if (kind === "meta") {
    const { data: project, error: projectError } = await admin.from("projects").select("meta_profile_id").eq("id", projectId).maybeSingle();
    if (projectError || !project) throw new Error("Não foi possível identificar o perfil Meta do dashboard.");
    if (project.meta_profile_id) {
      const { data: profile, error: profileError } = await admin.from("meta_profiles").select("status,expires_at,data_access_expires_at").eq("id", project.meta_profile_id).maybeSingle();
      if (profileError || !profile || profile.status !== "connected" || [profile.expires_at, profile.data_access_expires_at].some((value) => value && Date.parse(value) <= Date.now())) throw new Error("Renove a autorização do perfil Meta.");
      const { data: token, error } = await admin.rpc("read_meta_profile_secret", { p_profile_id: project.meta_profile_id });
      if (error) throw new Error("Não foi possível acessar a credencial do perfil Meta.");
      return typeof token === "string" && token.length ? token : undefined;
    }
  }
  const { data, error } = await admin.rpc("read_integration_secret", { p_project_id: projectId, p_kind: kind });
  if (error) throw new Error(`Não foi possível acessar a credencial ${kind}: ${error.message}`);
  return typeof data === "string" && data.length ? data : undefined;
}

export async function saveIntegrationSecret(admin: SupabaseClient, projectId: string, kind: "meta" | "pixel" | "xpag", value: string, expiresAt?: string) {
  const { error } = await admin.rpc("save_integration_secret", {
    p_project_id: projectId,
    p_kind: kind,
    p_value: value,
    p_expires_at: expiresAt ?? null,
  });
  if (error) throw new Error(`Não foi possível salvar a credencial ${kind}: ${error.message}`);
}

export async function deleteIntegrationSecret(admin: SupabaseClient, projectId: string, kind: "meta" | "pixel") {
  const { error } = await admin.rpc("delete_integration_secret", { p_project_id: projectId, p_kind: kind });
  if (error) throw new Error(`Não foi possível remover a credencial ${kind}: ${error.message}`);
}
