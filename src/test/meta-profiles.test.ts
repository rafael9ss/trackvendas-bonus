import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getIntegrationSecret } from "../../supabase/functions/_shared/integration-secrets";
import { identifyMetaToken, ownedMetaProfile, readMetaProfileToken, validateMetaToken } from "../../supabase/functions/_shared/meta-profiles";

const edge = vi.hoisted(() => ({ admin: {} as unknown }));
vi.mock("../../supabase/functions/_shared/supabase.ts", () => ({ adminClient: () => edge.admin }));
vi.mock("../../supabase/functions/_shared/auth.ts", () => ({ authorizeUserOrInternal: async () => ({ internal: false, userId: "owner-a" }) }));

const db = (project: unknown, profile: unknown, token: unknown = "stored-token") => {
  const rpc = vi.fn().mockResolvedValue({ data: token, error: null });
  const queries: Array<{ table: string; filters: Array<[string, unknown]> }> = [];
  const from = vi.fn((table: string) => {
    const query = { table, filters: [] as Array<[string, unknown]> };
    queries.push(query);
    const chain = { select: vi.fn(() => chain), eq: vi.fn((key: string, value: unknown) => { query.filters.push([key, value]); return chain; }), maybeSingle: vi.fn(async () => ({ data: table === "projects" ? project : profile, error: null })) };
    return chain;
  });
  return { client: { from, rpc } as never, rpc, queries };
};

describe("isolamento das credenciais dos perfis Meta", () => {
  it("exige proprietário ao localizar um perfil", async () => {
    const mock = db(null, { id: "profile-a", owner_id: "owner-a" });
    await ownedMetaProfile(mock.client, "profile-a", "owner-a");
    expect(mock.queries[0].filters).toEqual([["id", "profile-a"], ["owner_id", "owner-a"]]);
  });
  it("recusa perfil inexistente e segredo ausente", async () => {
    await expect(ownedMetaProfile(db(null, null).client, "other", "owner-a")).rejects.toThrow();
    await expect(readMetaProfileToken(db(null, null, null).client, "profile-a")).rejects.toThrow();
  });
  it("lê somente o segredo do perfil vinculado", async () => {
    const mock = db({ meta_profile_id: "profile-a" }, { status: "connected", expires_at: null, data_access_expires_at: null });
    expect(await getIntegrationSecret(mock.client, "dashboard-a", "meta")).toBe("stored-token");
    expect(mock.rpc).toHaveBeenCalledExactlyOnceWith("read_meta_profile_secret", { p_profile_id: "profile-a" });
  });
  it.each([
    { status: "attention", expires_at: null, data_access_expires_at: null },
    { status: "connected", expires_at: "2000-01-01T00:00:00Z", data_access_expires_at: null },
    { status: "connected", expires_at: null, data_access_expires_at: "2000-01-01T00:00:00Z" },
    null,
  ])("não usa token legado quando o perfil está inválido: %j", async (profile) => {
    const mock = db({ meta_profile_id: "profile-a" }, profile);
    await expect(getIntegrationSecret(mock.client, "dashboard-a", "meta")).rejects.toThrow();
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it("mantém fallback apenas para dashboard não migrado e pixel", async () => {
    const mock = db({ meta_profile_id: null }, null);
    await getIntegrationSecret(mock.client, "legacy", "meta");
    await getIntegrationSecret(mock.client, "pixel-dashboard", "pixel");
    expect(mock.rpc.mock.calls).toEqual([["read_integration_secret", { p_project_id: "legacy", p_kind: "meta" }], ["read_integration_secret", { p_project_id: "pixel-dashboard", p_kind: "pixel" }]]);
  });
});

describe("ações Meta preservam dashboard e seleções", () => {
  let handler: (req: Request) => Promise<Response>;
  let rpc: ReturnType<typeof vi.fn>;
  let tables: string[];
  const request = (body: Record<string, unknown>) => handler(new Request("https://supabase.test/meta-connect", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  beforeEach(async () => {
    vi.resetModules();
    tables = [];
    rpc = vi.fn(async (name: string) => ({ data: name === "read_meta_profile_secret" ? "private-token" : null, error: null }));
    edge.admin = { rpc, from: (table: string) => {
      tables.push(table);
      const result = { data: table === "meta_profiles" ? { id: "profile-a", owner_id: "owner-a", meta_user_id: "meta-user", app_id: "test-app", status: "connected" } : { status: "disconnected" }, error: null };
      const chain = { select: () => chain, eq: () => chain, update: () => chain, maybeSingle: async () => result, then: (resolve: (value: typeof result) => unknown) => Promise.resolve(result).then(resolve) };
      return chain;
    } };
    vi.stubGlobal("Deno", { serve: (fn: typeof handler) => { handler = fn; }, env: { get: (key: string) => ({ META_APP_ID: "test-app", META_APP_SECRET: "test-secret" })[key as "META_APP_ID"] } });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, json: async () => url.includes("debug_token") ? { data: { app_id: "test-app", user_id: "meta-user", is_valid: true, scopes: ["ads_read", "ads_management"] } } : url.includes("adaccounts") ? { data: [{ account_id: "allowed-account", name: "Available account", currency: "BRL" }] } : { id: "meta-user", name: "Saved profile" } })));
    await import("../../supabase/functions/meta-connect/index");
  });
  afterEach(() => vi.unstubAllGlobals());
  it("recusa contas alheias antes de criar qualquer dashboard", async () => {
    const response = await request({ action: "create-project", profileId: "profile-a", name: "New dashboard", accountIds: ["other-profile-account"] });
    expect(response.status).toBe(400);
    expect(rpc.mock.calls.map((call) => call[0])).toEqual(["read_meta_profile_secret"]);
    expect(tables).not.toContain("projects");
  });
  it("desconectar altera só a integração, mantendo contas selecionadas", async () => {
    const response = await request({ action: "disconnect", projectId: "dashboard-a" });
    expect(response.status).toBe(200);
    expect(tables).toEqual(["integrations"]);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("dashboard pausado não descobre contas nem inicia ação Graph", async () => {
    const response = await request({ action: "discover-accounts", projectId: "dashboard-a" });
    expect(response.status).toBe(409);
    expect(rpc).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("validação da identidade Facebook", () => {
  beforeEach(() => vi.stubGlobal("Deno", { env: { get: (key: string) => ({ META_APP_ID: "test-app", META_APP_SECRET: "test-secret" })[key as "META_APP_ID"] } }));
  afterEach(() => vi.unstubAllGlobals());
  const graph = (patch: Record<string, unknown> = {}, identity: Record<string, unknown> = { id: "meta-user", name: "Perfil de teste" }) => {
    const debug = { app_id: "test-app", user_id: "meta-user", is_valid: true, scopes: ["ads_read", "ads_management"], expires_at: 0, data_access_expires_at: 0, ...patch };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, json: async () => url.includes("debug_token") ? { data: debug } : identity })));
  };
  it("retorna somente metadados da identidade validada", async () => {
    graph();
    expect(await validateMetaToken("private-token")).toMatchObject({ meta_user_id: "meta-user", app_id: "test-app", status: "connected", expires_at: null });
    expect(JSON.stringify(await validateMetaToken("private-token"))).not.toContain("private-token");
  });
  it.each([{ is_valid: false }, { app_id: "another-app" }, { user_id: "another-user" }, { scopes: ["ads_read"] }, { expires_at: 1 }, { data_access_expires_at: 1 }])("recusa autorização inválida: %j", async (patch) => {
    graph(patch);
    await expect(validateMetaToken("private-token")).rejects.toThrow();
  });
  it("recupera apenas identidade comprovada do token legado expirado, sem validar autorização", async () => {
    graph({ is_valid: false, expires_at: 1, scopes: [] });
    expect(await identifyMetaToken("expired-private-token")).toEqual({ meta_user_id: "meta-user", app_id: "test-app" });
    await expect(validateMetaToken("expired-private-token")).rejects.toThrow();
  });
  it.each([{ app_id: "other-app" }, { user_id: undefined }])("não aceita identidade legada sem prova: %j", async (patch) => {
    graph(patch);
    await expect(identifyMetaToken("expired-private-token")).rejects.toThrow();
  });
});

describe("callback OAuth sem gravações em retornos inválidos", () => {
  let handler: (req: Request) => Promise<Response>;
  const validState = { user_id: "owner-a", project_id: null, profile_id: null, intent: "create", return_to: "/onboarding", expires_at: "2099-01-01T00:00:00Z" };
  beforeEach(async () => {
    vi.resetModules();
    vi.stubGlobal("Deno", { serve: (fn: typeof handler) => { handler = fn; }, env: { get: (key: string) => ({ META_APP_ID: "test-app", META_APP_SECRET: "test-secret", APP_ORIGIN: "https://trackvendas.test", SUPABASE_URL: "https://supabase.test" })[key as "META_APP_ID"] } });
    await import("../../supabase/functions/meta-oauth-callback/index");
  });
  afterEach(() => vi.unstubAllGlobals());
  it("consome estado também quando o usuário cancela e volta ao onboarding", async () => {
    const rpc = vi.fn(async (...args: unknown[]) => { void args; return { data: [validState], error: null }; });
    const from = vi.fn();
    edge.admin = { rpc, from };
    const response = await handler(new Request("https://supabase.test/callback?state=opaque-state&error=access_denied"));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain("/onboarding?meta=cancelled");
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0][0]).toBe("consume_meta_oauth_state");
    expect(from).not.toHaveBeenCalled();
  });
  it.each([{ state: [] }, { state: [{ ...validState, expires_at: "2000-01-01T00:00:00Z" }] }])("recusa replay e estado vencido: %j", async ({ state }) => {
    const rpc = vi.fn(async () => ({ data: state, error: null }));
    const from = vi.fn();
    edge.admin = { rpc, from };
    const response = await handler(new Request("https://supabase.test/callback?state=opaque-state&code=code"));
    expect(response.headers.get("location")).toContain("meta=error");
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(from).not.toHaveBeenCalled();
  });
  it("não substitui segredo ao retornar outra identidade na renovação", async () => {
    const rpc = vi.fn(async () => ({ data: [{ ...validState, profile_id: "profile-a", intent: "renew" }], error: null }));
    const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: { id: "profile-a", owner_id: "owner-a", meta_user_id: "original-user", app_id: "test-app" }, error: null }) };
    edge.admin = { rpc, from: vi.fn(() => chain) };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, json: async () => url.includes("oauth/access_token") ? { access_token: "private-token" } : url.includes("debug_token") ? { data: { app_id: "test-app", user_id: "other-user", is_valid: true, scopes: ["ads_read", "ads_management"] } } : { id: "other-user", name: "Other profile" } })));
    const response = await handler(new Request("https://supabase.test/callback?state=opaque-state&code=code"));
    expect(response.headers.get("location")).toContain("meta=error");
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(rpc.mock.calls)).not.toContain("save_meta_profile_secret");
    expect(response.headers.get("location")).not.toContain("private-token");
  });
  it("reutiliza identidade já salva sem inserir perfil duplicado", async () => {
    const rpc = vi.fn(async (name: string) => ({ data: name === "consume_meta_oauth_state" ? [validState] : "existing-profile", error: null }));
    const insert = vi.fn();
    const filters: Array<[string, unknown]> = [];
    const chain = { select: () => chain, order: () => chain, limit: () => chain, eq: (key: string, value: unknown) => { filters.push([key, value]); return chain; }, insert, update: () => chain, maybeSingle: async () => ({ data: { id: "existing-profile" }, error: null }), then: (resolve: (result: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve) };
    edge.admin = { rpc, from: vi.fn(() => chain) };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, json: async () => url.includes("oauth/access_token") ? { access_token: "private-token" } : url.includes("debug_token") ? { data: { app_id: "test-app", user_id: "meta-user", is_valid: true, scopes: ["ads_read", "ads_management"] } } : { id: "meta-user", name: "Saved profile" } })));
    const response = await handler(new Request("https://supabase.test/callback?state=opaque-state&code=code"));
    expect(response.headers.get("location")).toContain("meta=existing");
    expect(response.headers.get("location")).toContain("profile=existing-profile");
    expect(insert).not.toHaveBeenCalled();
    expect(filters).toContainEqual(["owner_id", "owner-a"]);
    expect(filters).toContainEqual(["meta_user_id", "meta-user"]);
    expect(filters).toContainEqual(["app_id", "test-app"]);
    expect(rpc).toHaveBeenCalledWith("save_authorized_meta_profile", expect.objectContaining({ p_owner_id: "owner-a", p_profile_id: "existing-profile", p_token: "private-token", p_identity: expect.objectContaining({ meta_user_id: "meta-user", app_id: "test-app" }) }));
    expect(rpc.mock.calls.filter((call) => call[0] === "save_authorized_meta_profile")).toHaveLength(1);
    expect(rpc.mock.calls.some((call) => call[0] === "save_meta_profile_secret")).toBe(false);
  });
});
