import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { runInNewContext } from "node:vm";
import { webcrypto } from "node:crypto";

const script = readFileSync(resolve(process.cwd(), "public/tracker.js"), "utf8");
type Touch = Record<string, unknown>;
async function tracker(options: { url?: string; links?: string[]; cookie?: string; stored?: { sessionId: string; first: Touch; last: Touch; expiresAt: number }; domains?: string[] } = {}) {
  const values = new Map<string, string>();
  if (options.stored) values.set("trackvendas:test:v1", JSON.stringify(options.stored));
  const links = (options.links ?? ["https://pay.hotmart.com/PRODUCT?checkoutMode=10"]).map((href) => ({ href }));
  const requests: Record<string, unknown>[] = [];
  const listeners: Record<string, (event: unknown) => void> = {};
  const fetch = (_url: string, init?: { body?: string }) => {
    if (init?.body) requests.push(JSON.parse(init.body));
    return Promise.resolve({ json: async () => ({ checkoutDomains: options.domains ?? ["pay.hotmart.com"], pixelIds: [] }) });
  };
  runInNewContext(script, {
    document: { currentScript: { src: "https://trackvendas.test/tracker.js?key=test", dataset: { endpoint: "https://track.test" } }, cookie: options.cookie ?? "", title: "Página", referrer: "", querySelectorAll: () => links, addEventListener: (name: string, listener: (event: unknown) => void) => { listeners[name] = listener; } },
    window: {}, location: { href: options.url ?? "https://sales.test/?utm_source=meta&utm_campaign=Campanha&campaign_id=120000000000001&adset_id=120000000000002&ad_id=120000000000003", search: new URL(options.url ?? "https://sales.test/?utm_source=meta&utm_campaign=Campanha&campaign_id=120000000000001&adset_id=120000000000002&ad_id=120000000000003").search },
    URL, URLSearchParams, crypto: webcrypto, localStorage: { getItem: (key: string) => values.get(key), setItem: (key: string, value: string) => values.set(key, value) }, fetch, console,
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { links, requests, values, click: () => listeners.click({ target: { closest: () => links[0] } }) };
}

describe("rastreador do checkout Hotmart", () => {
  it("leva xcod ao checkout com o mesmo ID da visita e os IDs Meta completos", async () => {
    const run = await tracker();
    const url = new URL(run.links[0].href);
    const page = run.requests.find((r) => r.event_name === "page_view")!;
    expect(url.searchParams.get("xcod")).toMatch(/^tvh[0-9a-f]{24}$/);
    expect(url.searchParams.get("xcod")).toBe(page.event_id);
    expect(url.searchParams.get("campaign_id")).toBe("120000000000001");
    expect(url.searchParams.get("checkoutMode")).toBe("10");
    run.click();
    expect(run.requests.filter((r) => r.event_name === "initiate_checkout")).toHaveLength(1);
    expect(new URL(run.links[0].href).searchParams.get("xcod")).toBe(page.event_id);
  });
  it("mantém códigos de terceiros e parâmetros comerciais", async () => {
    const run = await tracker({ links: ["https://pay.hotmart.com/PRODUCT?src=partner&sck=campaign&xcod=other-tool&off=offer&coupon=discount"] });
    const url = new URL(run.links[0].href);
    for (const [key, value] of Object.entries({ src: "partner", sck: "campaign", xcod: "other-tool", off: "offer", coupon: "discount" })) expect(url.searchParams.get(key)).toBe(value);
  });
  it("não adiciona a ponte Hotmart a outro checkout nem a domínio não autorizado", async () => {
    const run = await tracker({ domains: ["checkout.payt.com.br"], links: ["https://checkout.payt.com.br/item", "https://pay.hotmart.com/item"] });
    expect(new URL(run.links[0].href).searchParams.get("campaign_id")).toBe("120000000000001");
    expect(new URL(run.links[0].href).searchParams.has("xcod")).toBe(false);
    expect(run.links[1].href).toBe("https://pay.hotmart.com/item");
  });
  it("não perde a campanha ao retornar sem UTM com cookie de clique antigo", async () => {
    const touch = { occurred_at: new Date(Date.now() - 60_000).toISOString(), utm_source: "meta", campaign_id: "120000000000001", fbc: "old-click" };
    const run = await tracker({ url: "https://sales.test/offer", cookie: "_fbc=old-click", stored: { sessionId: "existing-session", first: touch, last: touch, expiresAt: Date.now() + 100_000 } });
    const page = run.requests.find((r) => r.event_name === "page_view")!;
    expect(page.session_id).toBe("existing-session");
    expect((page.attribution as { last: Touch }).last.campaign_id).toBe("120000000000001");
    expect(new URL(run.links[0].href).searchParams.get("campaign_id")).toBe("120000000000001");
  });
  it("gera outra referência ao abrir uma visita nova no mesmo navegador", async () => {
    const touch = { occurred_at: new Date().toISOString(), campaign_id: "120000000000001" };
    const stored = { sessionId: "same-session", first: touch, last: touch, expiresAt: Date.now() + 100_000 };
    const first = await tracker({ stored }); const second = await tracker({ stored });
    expect(new URL(first.links[0].href).searchParams.get("xcod")).not.toBe(new URL(second.links[0].href).searchParams.get("xcod"));
  });
});
