import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ admin: {} as unknown, deny: false, oldIdentity: "user-a" }));
vi.mock("../../supabase/functions/_shared/supabase.ts", () => ({ adminClient: () => state.admin }));
vi.mock("../../supabase/functions/_shared/auth.ts", () => ({ authorizeUserOrInternal: async () => {
  if (state.deny) throw new Response("Unauthorized", { status: 401 });
  return { internal: false, userId: "owner-a" };
} }));
vi.mock("../../supabase/functions/_shared/meta-profiles.ts", () => ({
  ownedMetaProfile: async (_admin: unknown, id: string, owner: string) => {
    if (id !== "profile-a" || owner !== "owner-a") throw new Error("Unowned");
    return { id, owner_id: owner, meta_user_id: "user-a", app_id: "app-a" };
  },
  readMetaProfileToken: async () => "private-token",
  validateMetaToken: async () => ({ meta_user_id: "user-a", app_id: "app-a", name: "Alice", status: "connected", expires_at: null }),
  identifyMetaToken: async () => ({ meta_user_id: state.oldIdentity, app_id: "app-a" }),
  listMetaProfileAccounts: async () => [{ externalId: "account-a", name: "Allowed", currency: "USD", timezone: "UTC", metaActive: true }],
}));

type Handler = (request: Request) => Promise<Response>;
const env: Record<string, string> = { META_APP_ID: "app-a", META_APP_SECRET: "app-secret", APP_ORIGIN: "https://app.test", SUPABASE_URL: "https://supabase.test" };
function database(resolve: (table: string, op: string) => unknown) {
  const writes: Array<{ table: string; value: unknown }> = [];
  const from = vi.fn((table: string) => {
    let op = "select";
    const result = () => ({ data: resolve(table, op), error: null });
    const chain = {
      select: () => chain, eq: () => chain, is: () => chain, order: () => chain, limit: () => chain,
      update: (value: unknown) => { op = "update"; writes.push({ table, value }); return chain; },
      insert: (value: unknown) => { op = "insert"; writes.push({ table, value }); return chain; },
      single: async () => result(), maybeSingle: async () => result(),
      then: (fn: (value: ReturnType<typeof result>) => unknown) => Promise.resolve(result()).then(fn),
    };
    return chain;
  });
  return { from, writes };
}

describe("contrato HTTP de criação de dashboards Meta", () => {
  let handler: Handler;
  let rpc: ReturnType<typeof vi.fn>;
  beforeEach(async () => {
    vi.resetModules(); state.deny = false;
    const db = database(() => null);
    rpc = vi.fn(async () => ({ data: "dashboard-new", error: null }));
    state.admin = { ...db, rpc };
    vi.stubGlobal("Deno", { serve: (fn: Handler) => { handler = fn; }, env: { get: (key: string) => env[key] } });
    await import("../../supabase/functions/meta-connect/index");
  });
  afterEach(() => vi.unstubAllGlobals());
  const call = (body: unknown) => handler(new Request("https://supabase.test/meta-connect", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  it("exige autenticação antes de criar", async () => {
    state.deny = true;
    expect((await call({ action: "create-project", name: "New" })).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("permite configurar Meta depois sem salvar um vínculo implícito", async () => {
    const response = await call({ action: "create-project", name: "New", accountIds: [] });
    expect(response.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("create_project_with_meta", expect.objectContaining({ p_profile_id: null, p_accounts: [], p_owner_id: "owner-a" }));
  });
  it("permite salvar perfil sem contas selecionadas", async () => {
    expect((await call({ action: "create-project", name: "New", metaProfileId: "profile-a", accountIds: [] })).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("create_project_with_meta", expect.objectContaining({ p_profile_id: "profile-a", p_accounts: [] }));
  });
  it.each([["account-a", 1], "account-a", ["foreign-account"]])("recusa seleção inválida: %j", async (accountIds) => {
    expect((await call({ action: "create-project", name: "New", profileId: "profile-a", accountIds })).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("recusa perfil de outro proprietário", async () => {
    expect((await call({ action: "create-project", name: "New", profileId: "other-profile", accountIds: [] })).status).toBe(422);
    expect(rpc).not.toHaveBeenCalled();
  });
  it.each(["A", "x".repeat(81)])("valida limites de nome antes da transação", async (name) => {
    expect((await call({ action: "create-project", name })).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("mantém moeda e metadados da conta do perfil escolhido", async () => {
    expect((await call({ action: "create-project", name: "New", profileId: "profile-a", accountIds: ["account-a"] })).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("create_project_with_meta", expect.objectContaining({ p_accounts: [expect.objectContaining({ externalId: "account-a", currency: "USD" })] }));
  });
  it("salva token por transação privada sem devolver a credencial", async () => {
    rpc.mockResolvedValue({ data: "profile-a", error: null });
    const response = await call({ action: "save-token-profile", name: "Perfil pessoal", token: "synthetic-private-input" });
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.profileId).toBe("profile-a");
    expect(JSON.stringify(result)).not.toContain("synthetic-private-input");
    expect(rpc).toHaveBeenCalledExactlyOnceWith("save_authorized_meta_profile", expect.objectContaining({ p_owner_id: "owner-a", p_profile_id: null, p_token: "synthetic-private-input", p_identity: expect.objectContaining({ authorization_method: "token", name: "Perfil pessoal" }) }));
  });
  it("renova somente perfil pertencente ao usuário sem alterar integrações", async () => {
    rpc.mockResolvedValue({ data: "profile-a", error: null });
    const db = database(() => []);
    state.admin = { ...db, rpc };
    expect((await call({ action: "save-token-profile", profileId: "profile-a", name: "Perfil pessoal", token: "synthetic-private-input" })).status).toBe(200);
    expect(db.writes).toHaveLength(0);
    expect(rpc).toHaveBeenCalledWith("save_authorized_meta_profile", expect.objectContaining({ p_profile_id: "profile-a" }));
    rpc.mockClear();
    expect((await call({ action: "save-token-profile", profileId: "foreign-profile", name: "Outro perfil", token: "synthetic-private-input" })).status).toBe(422);
    expect(rpc).not.toHaveBeenCalled();
  });
  it.each([{ name: "A", token: "synthetic" }, { name: "Valid", token: "" }, { name: "Valid", token: "contains spaces" }, { name: "Valid", token: "x".repeat(8193) }])("não grava entrada manual inválida: %j", async (input) => {
    expect((await call({ action: "save-token-profile", ...input })).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("OAuth reutiliza legado somente mediante identidade comprovada", () => {
  let handler: Handler;
  let rpc: ReturnType<typeof vi.fn>;
  let writes: Array<{ table: string; value: unknown }>;
  const savedState = { user_id: "owner-a", project_id: null, profile_id: null, return_to: "/onboarding", intent: "create", expires_at: "2099-01-01T00:00:00Z" };
  beforeEach(async () => {
    vi.resetModules(); state.oldIdentity = "user-a";
    const db = database((table, op) => table === "meta_profiles" && op === "select" ? null : { id: "new-profile" });
    // Identity lookup is empty; legacy lookup returns a migrated profile.
    let selections = 0;
    const from = vi.fn((table: string) => {
      if (table !== "meta_profiles") return db.from(table);
      const chain = db.from(table);
      const select = chain.select;
      chain.select = () => { selections++; return select(); };
      chain.maybeSingle = async () => ({ data: null, error: null });
      chain.then = (fn) => Promise.resolve({ data: selections === 2 ? [{ id: "legacy-profile" }] : null, error: null }).then(fn);
      return chain;
    });
    writes = db.writes;
    let consumed = false;
    rpc = vi.fn(async (name: string) => {
      if (name === "consume_meta_oauth_state") { const data = consumed ? [] : [savedState]; consumed = true; return { data, error: null }; }
      return { data: name === "save_authorized_meta_profile" ? "legacy-profile" : "secret-ref", error: null };
    });
    state.admin = { from, rpc };
    vi.stubGlobal("Deno", { serve: (fn: Handler) => { handler = fn; }, env: { get: (key: string) => env[key] } });
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ access_token: "new-token" }) })));
    await import("../../supabase/functions/meta-oauth-callback/index");
  });
  afterEach(() => vi.unstubAllGlobals());
  const call = (extra = "code=code") => handler(new Request(`https://supabase.test/callback?state=opaque&${extra}`));
  it("retorna perfil legado existente sem criar duplicata", async () => {
    const response = await call();
    expect(response.headers.get("location")).toContain("meta=existing");
    expect(response.headers.get("location")).toContain("profile=legacy-profile");
    expect(rpc).toHaveBeenCalledWith("save_authorized_meta_profile", expect.objectContaining({ p_profile_id: "legacy-profile" }));
    expect(writes).toHaveLength(0);
    expect(response.headers.get("location")).not.toContain("new-token");
  });
  it("replay não grava segredo novamente", async () => {
    await call(); const count = rpc.mock.calls.length;
    expect((await call()).headers.get("location")).toContain("meta=error");
    expect(rpc.mock.calls).toHaveLength(count + 1);
  });
  it("cancelamento consome estado e preserva os perfis", async () => {
    expect((await call("error=access_denied")).headers.get("location")).toContain("/onboarding?meta=cancelled");
    expect(writes).toHaveLength(0);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it("renovar perfil preserva a pausa do dashboard iniciador", async () => {
    const db = database((table) => table === "projects" ? { owner_id: "owner-a", meta_profile_id: "profile-a" } : null);
    const renewalRpc = vi.fn(async (name: string) => ({ data: name === "consume_meta_oauth_state" ? [{ ...savedState, project_id: "paused-dashboard", profile_id: "profile-a", intent: "renew" }] : "profile-a", error: null }));
    state.admin = { from: db.from, rpc: renewalRpc };
    const response = await call();
    expect(response.headers.get("location")).toContain("meta=connected");
    const update = db.writes.find((write) => write.table === "integrations");
    expect(update).toBeDefined();
    expect(update?.value).not.toHaveProperty("status");
    expect(update?.value).toMatchObject({ detail: expect.stringContaining("estado da integração preservado") });
    expect(renewalRpc.mock.calls.some(([name]) => name === "bind_meta_profile")).toBe(false);
  });
});
