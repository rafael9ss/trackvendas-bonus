import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { copyPixel, normalizePixelConfig, type Pixel } from "../functions/_shared/pixel-store";
import { MAX_DOMAINS, metaUtmTemplate, normalizeDomains, pixelSetupStatus, setupIssues, trackerSnippet } from "../functions/_shared/mcp-setup";

const mcpSource = readFileSync(resolve(process.cwd(), "supabase/functions/mcp/index.ts"), "utf8").replace(/\r\n/g, "\n");
const utmsPageSource = readFileSync(resolve(process.cwd(), "src/pages/UtmsPage.tsx"), "utf8");

describe("conector MCP: instalação do rastreamento", () => {
  it("normaliza domínios para host em minúsculas, sem repetição", () => {
    expect(normalizeDomains([" MeuSite.com ", "https://www.meusite.com/oferta?x=1", "meusite.com", ""], "tracking_domains")).toEqual(["meusite.com", "www.meusite.com"]);
    expect(normalizeDomains(undefined, "tracking_domains")).toEqual([]);
    expect(normalizeDomains([], "checkout_domains")).toEqual([]);
  });

  it("recusa o que não é uma lista de domínios públicos", () => {
    for (const bad of ["localhost", "127.0.0.1", "meu site.com", "meusite", "-x.com", "http://", "a..com", "<script>.com"]) {
      expect(() => normalizeDomains([bad], "tracking_domains"), bad).toThrow(/tracking_domains/);
    }
    expect(() => normalizeDomains("meusite.com", "tracking_domains")).toThrow(/lista/);
    expect(() => normalizeDomains([1], "checkout_domains")).toThrow(/lista/);
    expect(() => normalizeDomains(Array.from({ length: MAX_DOMAINS + 1 }, (_, index) => `site${index}.com`), "tracking_domains")).toThrow(/no máximo/);
  });

  it("gera o script do tracker no mesmo formato da página /utms", () => {
    expect(trackerSnippet("tv_pub_abc", "https://app.exemplo.com/tracker.js", "https://ref.supabase.co/")).toBe('<script async src="https://app.exemplo.com/tracker.js?key=tv_pub_abc" data-endpoint="https://ref.supabase.co/functions/v1/track"></script>');
    expect(utmsPageSource).toContain('const installSnippet = `<script async src="${trackerUrl}" data-endpoint="${trackerEndpoint}"></script>`;');
  });

  it("usa o mesmo modelo de UTM do painel", () => {
    expect(utmsPageSource).toContain(`const metaTemplate = "${metaUtmTemplate}";`);
  });

  it("informa o estado do pixel sem devolver o token da CAPI", () => {
    const secret = JSON.stringify({ "111111": "EAAsegredo-um", "222222": "" });
    const status = pixelSetupStatus({ pixels: [{ id: "111111", name: "Principal", status: "active" }, { id: "222222", name: "Reserva", status: "paused" }, { id: "x", name: "inválido" }] }, secret);
    expect(status).toEqual({
      has_active_pixel: true,
      capi_configured: true,
      pixels: [{ id: "111111", name: "Principal", status: "active", capi_token_saved: true }, { id: "222222", name: "Reserva", status: "paused", capi_token_saved: false }],
    });
    expect(JSON.stringify(status)).not.toContain("EAAsegredo");
  });

  it("entende o formato legado e a falta de pixel ou de token", () => {
    const legacy = pixelSetupStatus({ pixel_id: "333333" }, "EAAlegado");
    expect(legacy).toMatchObject({ has_active_pixel: true, capi_configured: true });
    expect(JSON.stringify(legacy)).not.toContain("EAAlegado");
    expect(pixelSetupStatus({ pixels: [{ id: "111111", status: "active" }] }, undefined)).toMatchObject({ has_active_pixel: true, capi_configured: false });
    expect(pixelSetupStatus({ pixels: [{ id: "111111", status: "paused" }] }, JSON.stringify({ "111111": "t" }))).toMatchObject({ has_active_pixel: false, capi_configured: false });
    expect(pixelSetupStatus(null)).toEqual({ has_active_pixel: false, capi_configured: false, pixels: [] });
  });

  it("lista as pendências do pré-voo", () => {
    expect(setupIssues({ trackingDomains: ["meusite.com"], providers: ["wiapy"], hasActivePixel: true, capiConfigured: true, lastPageEventAt: "2026-12-01T00:00:00Z", lastOrderAt: "2026-12-01T00:00:00Z" })).toEqual([]);
    expect(setupIssues({ trackingDomains: [], providers: [], hasActivePixel: false, capiConfigured: false, lastPageEventAt: null, lastOrderAt: null })).toHaveLength(5);
    expect(setupIssues({ trackingDomains: ["meusite.com"], providers: ["wiapy"], hasActivePixel: true, capiConfigured: false, lastPageEventAt: "x", lastOrderAt: "x" })).toEqual(["Há pixel ativo sem token da Conversions API salvo."]);
  });
});

describe("conector MCP: contrato de segurança", () => {
  const body = (name: string) => {
    const start = mcpSource.indexOf(`async function ${name}(`);
    const end = mcpSource.indexOf("\n}\n", start);
    expect(start, name).toBeGreaterThan(-1);
    return mcpSource.slice(start, end);
  };

  it("toda ferramenta de dashboard confere o dono antes de ler", () => {
    for (const name of ["getDashboardSetup", "getPeriodSummary", "listCampaigns", "getCampaignDaily"]) {
      expect(body(name), name).toContain("await assertOwnedDashboard(admin, ownerId, args.dashboard_id)");
    }
    expect(body("listDashboards")).toContain('.eq("owner_id", ownerId)');
    expect(body("listMetaProfiles")).toContain('.eq("owner_id", ownerId)');
    expect(body("createDashboard")).toContain("ownedMetaProfile(admin, args.profile_id, ownerId)");
    expect(body("createDashboard")).toContain("p_owner_id: ownerId");
    expect(body("copyPixelFromDashboard")).toContain("await assertOwnedDashboard(admin, ownerId, args.dashboard_id)");
    expect(body("copyPixelFromDashboard")).toContain("await assertOwnedDashboard(admin, ownerId, args.source_dashboard_id)");
  });

  it("só create_dashboard toca no webhook_token e ninguém devolve token", () => {
    expect(mcpSource.split("webhook_token").length - 1).toBe(mcpSource.slice(mcpSource.indexOf("async function createDashboard("), mcpSource.indexOf("function trackerInstallSnippet(")).split("webhook_token").length - 1);
    expect(body("getDashboardSetup")).not.toMatch(/webhook|secret_ref|pixelSecret\s*[,}]/);
    expect(body("listMetaProfiles")).not.toMatch(/token|secret/i);
    const copyReturn = body("copyPixelFromDashboard").slice(body("copyPixelFromDashboard").indexOf("return {"));
    expect(copyReturn).not.toMatch(/secrets|copied\.pixels[,\s}]/);
  });

  it("create_dashboard repassa os domínios validados", () => {
    expect(body("createDashboard")).toContain("p_tracking_domains: trackingDomains, p_checkout_domains: checkoutDomains");
    expect(body("createDashboard")).toContain('normalizeDomains(args.tracking_domains, "tracking_domains")');
  });
});

describe("conector MCP: cópia de pixel entre dashboards", () => {
  const pixel = (id: string, status: Pixel["status"] = "active"): Pixel => ({ id, name: `Pixel ${id}`, status, createdAt: "2026-01-01T00:00:00.000Z" });
  const now = "2026-12-13T00:00:00.000Z";

  it("copia o único pixel ativo com token sem mexer nos pixels do destino", () => {
    const source = { pixels: [pixel("111111"), pixel("222222", "paused")], secrets: { "111111": "tok-origem", "222222": "tok-pausado" } };
    const target = { pixels: [pixel("999999")], secrets: { "999999": "tok-destino" } };
    const copied = copyPixel(source, target, "", now);
    expect(copied.pixel).toEqual({ id: "111111", name: "Pixel 111111" });
    expect(copied.alreadyThere).toBe(false);
    expect(copied.pixels).toEqual([pixel("999999"), { id: "111111", name: "Pixel 111111", status: "active", createdAt: now }]);
    expect(copied.secrets).toEqual({ "999999": "tok-destino", "111111": "tok-origem" });
    expect(target.secrets).toEqual({ "999999": "tok-destino" });
  });

  it("troca o token e reativa quando o destino já tem o pixel", () => {
    const copied = copyPixel({ pixels: [pixel("111111")], secrets: { "111111": "novo" } }, { pixels: [pixel("111111", "paused")], secrets: { "111111": "velho" } }, "111111", now);
    expect(copied.alreadyThere).toBe(true);
    expect(copied.pixels).toEqual([pixel("111111")]);
    expect(copied.secrets).toEqual({ "111111": "novo" });
  });

  it("recusa origem sem token, pixel inexistente ou escolha ambígua, sem vazar token no erro", () => {
    const empty = { pixels: [], secrets: {} };
    expect(() => copyPixel({ pixels: [pixel("111111")], secrets: {} }, empty, "", now)).toThrow(/não tem pixel ativo com token/);
    expect(() => copyPixel({ pixels: [pixel("111111")], secrets: {} }, empty, "111111", now)).toThrow(/não tem token/);
    expect(() => copyPixel({ pixels: [pixel("111111")], secrets: { "111111": "t" } }, empty, "555555", now)).toThrow(/não encontrado/);
    const two = { pixels: [pixel("111111"), pixel("222222")], secrets: { "111111": "segredo-a", "222222": "segredo-b" } };
    expect(() => copyPixel(two, empty, "", now)).toThrow(/informe pixel_id \(111111, 222222\)/);
    try { copyPixel(two, empty, "", now); } catch (error) { expect(String(error)).not.toContain("segredo"); }
  });

  it("lê o formato gravado pelo painel, inclusive o legado", () => {
    expect(normalizePixelConfig({ pixels: [{ id: "111111", name: "A", status: "paused", createdAt: now }, { id: "abc" }] }, JSON.stringify({ "111111": "t", x: 1 }))).toEqual({ pixels: [{ id: "111111", name: "A", status: "paused", createdAt: now }], secrets: { "111111": "t" } });
    const legacy = normalizePixelConfig({ pixel_id: "333333" }, "token-puro");
    expect(legacy.secrets).toEqual({ "333333": "token-puro" });
    expect(legacy.pixels).toMatchObject([{ id: "333333", status: "active" }]);
  });
});
