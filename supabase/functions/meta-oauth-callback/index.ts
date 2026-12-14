import { identifyMetaToken, ownedMetaProfile, readMetaProfileToken, validateMetaToken } from "../_shared/meta-profiles.ts";
import { appOrigin, metaGraphVersion, metaJson, metaRedirectUri, sha256 } from "../_shared/meta-oauth.ts";
import { adminClient } from "../_shared/supabase.ts";

type TokenResponse = { access_token?: string; expires_in?: number };
type OAuthState = { project_id: string | null; profile_id: string | null; user_id: string; intent: string; return_to: string; expires_at: string };

Deno.serve(async (req) => {
  const url = new URL(req.url);
  let returnTo = "/integracoes";
  const toApp = (result: string, message?: string, profileId?: string) => {
    const params = new URLSearchParams({ meta: result });
    if (message) params.set("message", message);
    if (profileId) params.set("profile", profileId);
    return Response.redirect(`${appOrigin()}${returnTo}?${params}`, 302);
  };
  const state = url.searchParams.get("state");
  if (!state) return toApp("error", "Sessão de conexão inválida.");
  const admin = adminClient();
  const { data: consumed, error: stateError } = await admin.rpc("consume_meta_oauth_state", { p_state_hash: await sha256(state) });
  const savedState = (Array.isArray(consumed) ? consumed[0] : consumed) as OAuthState | undefined;
  if (stateError || !savedState) return toApp("error", "A sessão de conexão expirou. Tente novamente.");
  returnTo = savedState.return_to === "/onboarding" ? "/onboarding" : "/integracoes";
  if (Date.parse(savedState.expires_at) <= Date.now()) return toApp("error", "A sessão de conexão expirou. Tente novamente.");
  if (url.searchParams.has("error") || !url.searchParams.get("code")) return toApp("cancelled", "Conexão cancelada. Seus dados foram preservados.");
  const appId = Deno.env.get("META_APP_ID");
  const appSecret = Deno.env.get("META_APP_SECRET");
  if (!appId || !appSecret) return toApp("error", "O aplicativo Meta não está configurado.");
  try {
    if (savedState.project_id) {
      const { data: project, error } = await admin.from("projects").select("owner_id,meta_profile_id").eq("id", savedState.project_id).single();
      if (error || project.owner_id !== savedState.user_id || (project.meta_profile_id && project.meta_profile_id !== savedState.profile_id)) throw new Error();
    }
    const shortParams = new URLSearchParams({ client_id: appId, client_secret: appSecret, redirect_uri: metaRedirectUri(), code: url.searchParams.get("code")! });
    const short = await metaJson<TokenResponse>(`https://graph.facebook.com/${metaGraphVersion()}/oauth/access_token?${shortParams}`);
    if (!short.access_token) throw new Error();
    const longParams = new URLSearchParams({ grant_type: "fb_exchange_token", client_id: appId, client_secret: appSecret, fb_exchange_token: short.access_token });
    const long = await metaJson<TokenResponse>(`https://graph.facebook.com/${metaGraphVersion()}/oauth/access_token?${longParams}`);
    const token = long.access_token || short.access_token;
    const identity = await validateMetaToken(token);
    let profileId = savedState.profile_id;
    let reused = false;
    if (profileId) {
      const expected = await ownedMetaProfile(admin, profileId, savedState.user_id);
      // A migrated credential with unknown identity cannot be replaced by an arbitrary login.
      if (!expected.meta_user_id || expected.meta_user_id !== identity.meta_user_id || expected.app_id !== identity.app_id) return toApp("error", "A conta retornada é diferente do perfil deste dashboard. Use a mesma conta ou crie um novo dashboard.");
    } else {
      const { data: existing, error } = await admin.from("meta_profiles").select("id").eq("owner_id", savedState.user_id).eq("meta_user_id", identity.meta_user_id).eq("app_id", identity.app_id).order("created_at").order("id").limit(1).maybeSingle();
      if (error) throw new Error();
      profileId = existing?.id ?? null;
      reused = Boolean(profileId);
      if (!profileId) {
        const { data: legacy, error: legacyError } = await admin.from("meta_profiles").select("id").eq("owner_id", savedState.user_id).is("meta_user_id", null);
        if (legacyError) throw new Error();
        for (const candidate of legacy ?? []) {
          try {
            const oldIdentity = await identifyMetaToken(await readMetaProfileToken(admin, candidate.id));
            if (oldIdentity.meta_user_id === identity.meta_user_id && oldIdentity.app_id === identity.app_id) {
              profileId = candidate.id;
              reused = true;
              break;
            }
          } catch { /* An unverifiable old credential cannot establish identity. */ }
        }
      }
    }
    const { data: publishedId, error: publicationError } = await admin.rpc("save_authorized_meta_profile", {
      p_owner_id: savedState.user_id, p_profile_id: profileId, p_identity: identity, p_token: token,
    });
    if (publicationError || typeof publishedId !== "string" || !publishedId) throw new Error();
    profileId = publishedId;
    if (savedState.project_id) {
      if (!savedState.profile_id) {
        const { error } = await admin.rpc("bind_meta_profile", { p_owner_id: savedState.user_id, p_project_id: savedState.project_id, p_profile_id: profileId });
        if (error) throw new Error();
      }
      const { error } = await admin.from("integrations").update({
        ...(!savedState.profile_id ? { status: "connected" } : {}),
        detail: savedState.profile_id ? `Autorização de ${identity.name} renovada; estado da integração preservado` : `Perfil ${identity.name} conectado`,
        last_event_at: new Date().toISOString(),
      }).eq("project_id", savedState.project_id).eq("kind", "meta");
      if (error) throw new Error();
    }
    return toApp(reused ? "existing" : "connected", reused ? "Este perfil já estava salvo e foi reutilizado. Para adicionar outro, entre com outra conta no Facebook." : "Perfil Meta autorizado e salvo.", profileId!);
  } catch {
    return toApp("error", "Não foi possível concluir a autorização Meta. Verifique as permissões e tente novamente.");
  }
});
