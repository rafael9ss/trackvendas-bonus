import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { validateMetaToken } from "../../supabase/functions/_shared/meta-profiles";

describe("tokens Meta de aplicativos externos", () => {
  beforeEach(() => vi.stubGlobal("Deno", { env: { get: () => undefined } }));
  afterEach(() => vi.unstubAllGlobals());
  function graph(patch: Record<string, unknown> = {}) {
    const fetcher = vi.fn(async (url: string) => ({ ok: true, json: async () => url.includes("debug_token") ? { data: { app_id: "external-app", user_id: "external-user", type: "USER", is_valid: true, scopes: ["ads_read", "ads_management"], ...patch } } : { id: "external-user", name: "External profile" } }));
    vi.stubGlobal("fetch", fetcher);
    return fetcher;
  }
  it("comprova usuário e aplicativo sem depender do segredo do nosso app", async () => {
    const fetcher = graph();
    const result = await validateMetaToken("synthetic-private-token", "token");
    expect(result).toMatchObject({ meta_user_id: "external-user", app_id: "external-app", status: "connected" });
    expect(JSON.stringify(result)).not.toContain("synthetic-private-token");
    const debugUrl = new URL(fetcher.mock.calls.find(([url]) => url.includes("debug_token"))![0]);
    expect(debugUrl.searchParams.get("access_token")).toBe("synthetic-private-token");
  });
  it.each([{ type: "PAGE" }, { type: undefined }, { app_id: undefined }, { user_id: "wrong-user" }, { scopes: ["ads_read"] }, { is_valid: false }, { expires_at: 1 }, { data_access_expires_at: 1 }])("recusa prova incompleta ou inválida: %j", async (patch) => {
    graph(patch);
    await expect(validateMetaToken("synthetic-private-token", "token")).rejects.toThrow();
  });
  it("não relaxa a validação OAuth do nosso aplicativo", async () => {
    vi.stubGlobal("Deno", { env: { get: (key: string) => key === "META_APP_ID" ? "own-app" : "own-secret" } });
    graph();
    await expect(validateMetaToken("synthetic-private-token")).rejects.toThrow();
  });
  it("recusa token que não consegue autorizar a inspeção do aplicativo emissor", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, json: async () => ({ error: { message: "Access denied" } }) })));
    await expect(validateMetaToken("synthetic-private-token", "token")).rejects.toThrow();
  });
});
