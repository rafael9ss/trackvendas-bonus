import { authorizeUserOrInternal } from "../_shared/auth.ts";
import { getIntegrationSecret } from "../_shared/integration-secrets.ts";
import { identifyMetaToken, listMetaProfileAccounts, ownedMetaProfile, readMetaProfileToken, validateMetaToken } from "../_shared/meta-profiles.ts";
import { base64Url, metaGraphVersion, metaRedirectUri, sha256 } from "../_shared/meta-oauth.ts";
import { json, options } from "../_shared/http.ts";
import { adminClient } from "../_shared/supabase.ts";

Deno.serve(async (req) => {
  const preflight = options(req); if (preflight) return preflight;
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const action = typeof body.action === "string" ? body.action : "start";
  const projectId = typeof body.projectId === "string" ? body.projectId : "";
  const admin = adminClient();
  let auth;
  try { auth = await authorizeUserOrInternal(req, admin, projectId || undefined); } catch (response) { if (response instanceof Response) return response; throw response; }
  try {
    if (["list-profiles", "discover-profile-accounts", "create-project", "bind-profile", "start", "save-token-profile"].includes(action) && auth.internal) return json({ error: "Sessão de usuário necessária." }, 403);
    const ownerId = auth.internal ? "" : auth.userId;
    if (action === "list-profiles") {
      const { data: profiles, error } = await admin.from("meta_profiles").select("id,name,meta_user_id,app_id,status,expires_at,data_access_expires_at,last_validated_at,authorization_method").eq("owner_id", ownerId).order("name");
      const { data: projects, error: projectError } = await admin.from("projects").select("id,name,meta_profile_id").eq("owner_id", ownerId);
      if (error || projectError) throw new Error();
      return json({ profiles: (profiles ?? []).map((profile) => ({ ...profile, legacy: !profile.meta_user_id, dashboards: (projects ?? []).filter((project) => project.meta_profile_id === profile.id).map(({ id, name }) => ({ id, name })) })) });
    }
    const profileId = typeof body.profileId === "string" ? body.profileId : typeof body.metaProfileId === "string" ? body.metaProfileId : "";
    if (action === "save-token-profile") {
      const token = typeof body.token === "string" ? body.token.trim() : "";
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!token || token.length > 8192 || /\s/.test(token) || name.length < 2 || name.length > 160) return json({ error: "Informe o nome do perfil e um token válido." }, 400);
      const expected = profileId ? await ownedMetaProfile(admin, profileId, ownerId) : null;
      if (expected && (!expected.meta_user_id || !expected.app_id)) return json({ error: "A identidade do perfil anterior ainda não foi verificada. Recupere essa conexão antes de substituir o token." }, 409);
      let identity;
      try { identity = await validateMetaToken(token, "token"); await listMetaProfileAccounts(token); }
      catch { return json({ error: "Não foi possível verificar este token. Confira a validade, as permissões ads_read e ads_management e o acesso do usuário ao aplicativo que emitiu o token." }, 422); }
      if (expected && (identity.meta_user_id !== expected.meta_user_id || identity.app_id !== expected.app_id)) return json({ error: "Este token pertence a outro perfil ou aplicativo. Cadastre um novo perfil para usá-lo em outro dashboard." }, 409);
      const { data: matches, error: matchError } = await admin.from("meta_profiles").select("id").eq("owner_id", ownerId).eq("app_id", identity.app_id).eq("meta_user_id", identity.meta_user_id).order("created_at").limit(1);
      if (matchError) throw new Error();
      const { data: savedId, error } = await admin.rpc("save_authorized_meta_profile", { p_owner_id: ownerId, p_profile_id: expected?.id ?? null, p_identity: { ...identity, name, authorization_method: "token" }, p_token: token });
      if (error || typeof savedId !== "string") throw new Error();
      const saved = await ownedMetaProfile(admin, savedId, ownerId);
      const { data: dashboards, error: dashboardError } = await admin.from("projects").select("id,name").eq("owner_id", ownerId).eq("meta_profile_id", savedId);
      if (dashboardError) throw new Error();
      return json({ ok: true, profileId: savedId, existing: !!expected || !!matches?.length, profile: { id: saved.id, name: saved.name, meta_user_id: saved.meta_user_id, app_id: saved.app_id, status: saved.status, expires_at: saved.expires_at, data_access_expires_at: saved.data_access_expires_at, authorization_method: saved.authorization_method, legacy: false, dashboards: dashboards ?? [] } });
    }
    if (action === "create-project" && !profileId) {
      if (body.accountIds !== undefined && (!Array.isArray(body.accountIds) || body.accountIds.length)) return json({ error: "Escolha um perfil antes de selecionar contas." }, 400);
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (name.length < 2 || name.length > 80) return json({ error: "Informe um nome de 2 a 80 caracteres." }, 400);
      const { data, error } = await admin.rpc("create_project_with_meta", projectArgs(body, ownerId, name, null, []));
      if (error) throw new Error();
      return json({ ok: true, projectId: data });
    }
    if (["discover-profile-accounts", "create-project", "bind-profile"].includes(action)) {
      const profile = await ownedMetaProfile(admin, profileId, ownerId);
      const token = await readMetaProfileToken(admin, profile.id);
      const identity = await validateMetaToken(token, profile.authorization_method ?? "oauth");
      if (profile.meta_user_id && (identity.meta_user_id !== profile.meta_user_id || identity.app_id !== profile.app_id)) throw new Error();
      if (profile.authorization_method === "token") identity.name = profile.name;
      const { error: validationError } = await admin.from("meta_profiles").update(identity).eq("id", profile.id);
      if (validationError) throw new Error();
      if (action === "bind-profile") {
        const { error } = await admin.rpc("bind_meta_profile", { p_owner_id: ownerId, p_project_id: projectId, p_profile_id: profile.id });
        if (error) throw new Error();
        return json({ ok: true, profileId: profile.id });
      }
      const accounts = await listMetaProfileAccounts(token);
      if (action === "discover-profile-accounts") return json({ ok: true, accounts, profile: { id: profile.id, ...identity, authorization_method: profile.authorization_method ?? "oauth", legacy: false } });
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (name.length < 2 || name.length > 80) return json({ error: "Informe um nome de 2 a 80 caracteres." }, 400);
      if (body.accountIds !== undefined && (!Array.isArray(body.accountIds) || body.accountIds.some((id) => typeof id !== "string"))) return json({ error: "Lista de contas inválida." }, 400);
      const ids = accountIds(body.accountIds);
      if (ids.length > 100 || !ids.every((id) => accounts.some((account) => account.externalId === id))) return json({ error: "Selecione contas disponíveis neste perfil." }, 400);
      const { data, error } = await admin.rpc("create_project_with_meta", projectArgs(body, ownerId, name, profile.id, accounts.filter((account) => ids.includes(account.externalId))));
      if (error) return json({ error: "Não foi possível criar o dashboard. Nenhuma configuração parcial foi salva." }, 422);
      return json({ ok: true, projectId: data });
    }
    if (action === "start") {
      let expectedProfileId = profileId || null;
      if (projectId) {
        const { data: project, error } = await admin.from("projects").select("meta_profile_id").eq("id", projectId).single();
        if (error) throw new Error();
        if (project.meta_profile_id && profileId && project.meta_profile_id !== profileId) return json({ error: "Crie outro dashboard para usar um perfil diferente." }, 409);
        expectedProfileId = project.meta_profile_id || profileId || null;
      }
      if (expectedProfileId) {
        const profile = await ownedMetaProfile(admin, expectedProfileId, ownerId);
        if (profile.authorization_method === "token") return json({ error: "Renove este perfil informando outro token do mesmo usuário e aplicativo." }, 409);
        if (!profile.meta_user_id) {
          // Establish the old credential's identity before accepting any replacement login.
          let existingIdentity;
          try { existingIdentity = await identifyMetaToken(await readMetaProfileToken(admin, profile.id)); }
          catch { return json({ error: "Não foi possível confirmar o perfil anterior. Crie um novo dashboard para conectar outro perfil ou solicite a recuperação desta conexão." }, 409); }
          const { error } = await admin.from("meta_profiles").update(existingIdentity).eq("id", profile.id);
          if (error) throw new Error();
        }
      }
      const appId = Deno.env.get("META_APP_ID");
      if (!appId || !Deno.env.get("META_APP_SECRET")) return json({ error: "O aplicativo Meta não está configurado." }, 503);
      const state = base64Url(crypto.getRandomValues(new Uint8Array(32)));
      const { error } = await admin.from("meta_oauth_states").insert({ state_hash: await sha256(state), project_id: projectId || null, profile_id: expectedProfileId, user_id: ownerId, intent: expectedProfileId ? "renew" : "create", return_to: body.returnTo === "/onboarding" ? "/onboarding" : "/integracoes", expires_at: new Date(Date.now() + 10 * 60_000).toISOString() });
      if (error) throw new Error();
      const params = new URLSearchParams({ client_id: appId, redirect_uri: metaRedirectUri(), state, response_type: "code", scope: "ads_read,ads_management", auth_type: "rerequest" });
      return json({ authorizeUrl: `https://www.facebook.com/${metaGraphVersion()}/dialog/oauth?${params}` });
    }
    if (!projectId) return json({ error: "projectId é obrigatório." }, 400);
    if (action === "clone") {
      const destinationId = typeof body.destinationProjectId === "string" ? body.destinationProjectId : "";
      if (!destinationId || destinationId === projectId || auth.internal) return json({ error: "Informe outro dashboard de sua conta." }, 400);
      const { data: projects, error } = await admin.from("projects").select("id,owner_id,meta_profile_id").in("id", [projectId, destinationId]).eq("owner_id", ownerId);
      const source = projects?.find((project) => project.id === projectId);
      const destination = projects?.find((project) => project.id === destinationId);
      if (error || !source?.meta_profile_id || !destination || destination.meta_profile_id) return json({ error: "Selecione explicitamente um perfil salvo ao criar o dashboard." }, 409);
      const { data: sourceConnection } = await admin.from("integrations").select("status").eq("project_id", projectId).eq("kind", "meta").maybeSingle();
      if (sourceConnection?.status !== "connected") return json({ error: "A conexão Meta de origem precisa estar ativa." }, 409);
      if (!Array.isArray(body.accountIds) || body.accountIds.some((id) => typeof id !== "string")) return json({ error: "Lista de contas inválida." }, 400);
      const token = await getIntegrationSecret(admin, projectId, "meta");
      if (!token) throw new Error();
      const accounts = await listMetaProfileAccounts(token);
      const ids = accountIds(body.accountIds);
      if (ids.length > 100 || !ids.every((id) => accounts.some((account) => account.externalId === id))) return json({ error: "Contas indisponíveis no perfil selecionado." }, 403);
      const { error: cloneError } = await admin.rpc("clone_meta_profile_binding", { p_owner_id: ownerId, p_destination_id: destinationId, p_profile_id: source.meta_profile_id, p_accounts: accounts.filter((account) => ids.includes(account.externalId)) });
      if (cloneError) throw new Error();
      return json({ ok: true, sourceProjectId: projectId, destinationProjectId: destinationId });
    }
    if (action === "status") {
      const [{ data: integration }, { data: accounts }] = await Promise.all([admin.from("integrations").select("status,detail,last_event_at").eq("project_id", projectId).eq("kind", "meta").maybeSingle(), admin.from("ad_accounts").select("id,external_id,name,currency,timezone,active,last_sync_at").eq("project_id", projectId).order("name")]);
      return json({ integration, accounts: accounts ?? [] });
    }
    if (action === "disconnect") {
      const { error } = await admin.from("integrations").update({ status: "disconnected", detail: "Meta Ads pausado" }).eq("project_id", projectId).eq("kind", "meta");
      if (error) throw new Error();
      return json({ ok: true });
    }
    const { data: integration, error: integrationError } = await admin.from("integrations").select("status").eq("project_id", projectId).eq("kind", "meta").maybeSingle();
    if (integrationError) throw new Error();
    if (action !== "reconnect" && integration?.status !== "connected") return json({ error: "Conecte a Meta neste dashboard." }, 409);
    let reconnectProfile = null;
    if (action === "reconnect") {
      const { data: project } = await admin.from("projects").select("meta_profile_id").eq("id", projectId).single();
      reconnectProfile = project?.meta_profile_id ? await ownedMetaProfile(admin, project.meta_profile_id, ownerId) : null;
    }
    const token = await getIntegrationSecret(admin, projectId, "meta").catch(() => undefined);
    if (!token) return action === "reconnect" ? json({ ok: false, requiresOAuth: reconnectProfile?.authorization_method !== "token", requiresToken: reconnectProfile?.authorization_method === "token" }) : json({ error: "Renove a autorização Meta." }, 409);
    if (action === "reconnect") {
      const profile = reconnectProfile;
      try { const identity = await validateMetaToken(token, profile?.authorization_method ?? "oauth"); if (profile?.meta_user_id && (identity.meta_user_id !== profile.meta_user_id || identity.app_id !== profile.app_id)) throw new Error(); } catch { return json({ ok: false, requiresOAuth: profile?.authorization_method !== "token", requiresToken: profile?.authorization_method === "token" }); }
      const { error } = await admin.from("integrations").update({ status: "connected", detail: "Meta Ads conectado" }).eq("project_id", projectId).eq("kind", "meta");
      if (error) throw new Error();
      return json({ ok: true });
    }
    if (action !== "discover-accounts" && action !== "add-accounts") return json({ error: "Ação inválida." }, 400);
    const accounts = await listMetaProfileAccounts(token);
    if (action === "discover-accounts") return json({ ok: true, accounts });
    if (!Array.isArray(body.accountIds) || body.accountIds.some((id) => typeof id !== "string")) return json({ error: "Lista de contas inválida." }, 400);
    const ids = accountIds(body.accountIds);
    if (!validAccounts(ids, accounts)) return json({ error: "Selecione contas disponíveis nesta conexão." }, 400);
    const { data: existing, error: existingError } = await admin.from("ad_accounts").select("external_id").eq("project_id", projectId).in("external_id", ids);
    if (existingError) throw new Error();
    const additions = accounts.filter((account) => ids.includes(account.externalId) && !existing?.some((row) => row.external_id === account.externalId)).map((account) => ({ project_id: projectId, external_id: account.externalId, name: account.name, currency: account.currency, timezone: account.timezone, active: account.metaActive }));
    if (additions.length) { const { error } = await admin.from("ad_accounts").insert(additions); if (error) throw new Error(); }
    return json({ ok: true, added: additions.length, alreadyAdded: ids.length - additions.length });
  } catch {
    return json({ error: "Não foi possível concluir a operação Meta. Verifique a autorização do perfil e tente novamente." }, 422);
  }
});

function accountIds(value: unknown) { return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === "string").map((id) => id.replace(/^act_/, "").trim()).filter(Boolean))] : []; }
function validAccounts(ids: string[], accounts: Awaited<ReturnType<typeof listMetaProfileAccounts>>) { return ids.length > 0 && ids.length <= 100 && ids.every((id) => accounts.some((account) => account.externalId === id)); }
function projectArgs(body: Record<string, unknown>, ownerId: string, name: string, profileId: string | null, accounts: Awaited<ReturnType<typeof listMetaProfileAccounts>>) {
  const domains = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length <= 253).slice(0, 100) : [];
  return { p_owner_id: ownerId, p_name: name, p_slug: name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + "-" + crypto.randomUUID().slice(0, 8), p_profile_id: profileId, p_accounts: accounts, p_provider: typeof body.provider === "string" ? body.provider : "payt", p_tracking_domains: domains(body.trackingDomains), p_checkout_domains: domains(body.checkoutDomains) };
}
