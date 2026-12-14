import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { runInNewContext } from "node:vm";
import { webcrypto } from "node:crypto";

const script = readFileSync(resolve(process.cwd(), "public/tracker.js"), "utf8");

class FakeNode {
  id?: string;
  style: Record<string, string> = {};
  children: FakeNode[] = [];
  text = "";
  parentNode?: FakeNode;
  set textContent(value: string) { this.text = value; this.children = []; }
  get textContent() { return this.text; }
  appendChild(child: FakeNode) { child.parentNode = this; this.children.push(child); return child; }
  removeChild(child: FakeNode) { this.children = this.children.filter((item) => item !== child); }
  addEventListener() {}
}
const node = () => new FakeNode();
const allText = (root: FakeNode): string => [root.text, ...root.children.map(allText)].join(" ");

async function page(options: { query?: string; hostname?: string; links?: string[]; trackingDomains?: string[]; checkoutDomains?: string[]; postStatus?: number } = {}) {
  const requests: Array<{ event_name: string; properties: Record<string, unknown> }> = [];
  const body = node();
  const links = (options.links ?? ["https://xpag.global/pay/abc"]).map((href) => ({ href }));
  const byId: Record<string, FakeNode> = {};
  const document = {
    currentScript: { src: "https://trackvendas.test/tracker.js?key=tv_pub_exemplo123456", dataset: { endpoint: "https://track.test" } },
    cookie: "_fbp=fb.1.1.2", title: "Página", referrer: "", body,
    querySelectorAll: () => links, addEventListener: () => {},
    getElementById: (id: string) => byId[id] ?? null,
    createElement: () => node(),
  };
  const realAppend = body.appendChild.bind(body);
  body.appendChild = (child: FakeNode) => { if (child.id) byId[child.id] = child; return realAppend(child); };
  const fetch = (_url: string, init?: { body?: string }) => {
    if (init?.body) { requests.push(JSON.parse(init.body)); return Promise.resolve({ status: options.postStatus ?? 202 }); }
    return Promise.resolve({ json: async () => ({ checkoutDomains: options.checkoutDomains ?? ["xpag.global"], trackingDomains: options.trackingDomains ?? ["sales.test"], pixelIds: [] }) });
  };
  const search = options.query ?? "?utm_source=teste&ad_id=999003&tv_debug=1";
  runInNewContext(script, {
    document, window: {}, location: { href: `https://${options.hostname ?? "sales.test"}/${search}`, search, hostname: options.hostname ?? "sales.test" },
    URL, URLSearchParams, Array, crypto: webcrypto, console,
    localStorage: { getItem: () => null, setItem: () => {} }, fetch,
  });
  await new Promise((resolveWait) => setTimeout(resolveWait, 10));
  return { requests, panel: byId["tv-debug"], links };
}

describe("modo teste do rastreador (?tv_debug=1)", () => {
  it("não mostra painel nem marca os eventos em visitas normais", async () => {
    const run = await page({ query: "?utm_source=meta" });
    expect(run.panel).toBeUndefined();
    expect(run.requests.length).toBeGreaterThan(0);
    expect(run.requests.every((item) => item.properties.tv_debug === undefined)).toBe(true);
  });

  it("mostra chave, UTMs, link de checkout marcado e eventos aceitos, e marca os eventos como teste", async () => {
    const run = await page();
    const text = allText(run.panel);
    expect(text).toContain("tv_pub_exemp…");
    expect(text).toContain("utm_source=teste");
    expect(text).toContain("ad_id=999003");
    expect(text).toContain("sales.test está autorizado");
    expect(text).toContain("xpag.global/pay/abc com");
    expect(text).toMatch(/page_view 202/);
    expect(text).toMatch(/view_content 202/);
    expect(run.requests.every((item) => item.properties.tv_debug === true)).toBe(true);
    expect(new URL(run.links[0].href).searchParams.get("ad_id")).toBe("999003");
  });

  it("avisa quando o domínio da página não está cadastrado e o rastreamento recusa", async () => {
    const run = await page({ hostname: "outra-pagina.test", postStatus: 403 });
    const text = allText(run.panel);
    expect(text).toContain("outra-pagina.test NÃO está nos domínios de rastreamento");
    expect(text).toContain("page_view 403");
    expect(text).toContain("403 significa que o domínio desta página não está cadastrado");
  });

  it("avisa quando não há link para o domínio de checkout nem UTM na visita", async () => {
    const run = await page({ query: "?tv_debug=1", links: ["https://outro-site.test/"] });
    const text = allText(run.panel);
    expect(text).toContain("nenhum link para xpag.global nesta página");
    expect(text).toContain("nenhum na URL desta visita");
  });

  it("mostra texto da URL como texto, sem interpretar HTML", async () => {
    const run = await page({ query: "?utm_source=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E&tv_debug=1" });
    const text = allText(run.panel);
    expect(text).toContain("utm_source=<img src=x onerror=alert(1)>");
  });
});
