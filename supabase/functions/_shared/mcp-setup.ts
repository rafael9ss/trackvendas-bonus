// Regras puras do conector MCP para montar e conferir a instalação do
// rastreamento. Ficam fora de mcp/index.ts para serem testadas sem Deno.

export const MAX_DOMAINS = 20;
const HOST_RE = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

// Mesmo modelo de UTM da página /utms (src/pages/UtmsPage.tsx).
export const metaUtmTemplate = "utm_source=meta&utm_campaign={{campaign.name}}&utm_medium={{adset.name}}&utm_content={{ad.name}}&utm_term={{placement}}&campaign_id={{campaign.id}}&adset_id={{adset.id}}&ad_id={{ad.id}}&placement={{placement}}&site_source_name={{site_source_name}}";

// Aceita host ("meusite.com") ou URL ("https://meusite.com/pagina") e devolve
// só o host em minúsculas, sem repetição — mesma normalização do painel, mas
// recusando o que não é um domínio público (IP, localhost, host sem ponto).
export function normalizeDomains(value: unknown, label: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) throw new Error(`${label} deve ser uma lista de domínios.`);
  const hosts = (value as string[]).map((item) => item.trim()).filter(Boolean).map((item) => {
    let host = "";
    try { host = new URL(item.includes("://") ? item : `https://${item}`).hostname.toLowerCase().replace(/\.$/, ""); } catch { /* cai na validação abaixo */ }
    if (!HOST_RE.test(host)) throw new Error(`${label}: domínio inválido "${item.slice(0, 80)}". Use só o host, como meusite.com.`);
    return host;
  });
  const unique = [...new Set(hosts)];
  if (unique.length > MAX_DOMAINS) throw new Error(`${label}: no máximo ${MAX_DOMAINS} domínios.`);
  return unique;
}

// Mesmo formato do installSnippet da página /utms.
export function trackerSnippet(publicKey: string, trackerUrl: string, supabaseUrl: string) {
  return `<script async src="${trackerUrl}?key=${publicKey}" data-endpoint="${supabaseUrl.replace(/\/+$/, "")}/functions/v1/track"></script>`;
}

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }

// Lê a integração Pixel no mesmo formato gravado por pixel-config (lista
// "pixels" ou o legado "pixel_id" com um único token) e devolve só o estado:
// o token da CAPI entra aqui e nunca sai — vira apenas um verdadeiro/falso.
export function pixelSetupStatus(config: unknown, rawSecret?: string) {
  const current = isRecord(config) ? config : {};
  const legacyId = typeof current.pixel_id === "string" ? current.pixel_id.trim() : "";
  let secrets: Record<string, unknown> = {};
  try { const parsed = rawSecret ? JSON.parse(rawSecret) : {}; if (isRecord(parsed)) secrets = parsed; } catch { /* legado com um único token */ }
  const hasToken = (id: string) => (typeof secrets[id] === "string" && (secrets[id] as string).length > 0) || (id === legacyId && Boolean(rawSecret) && !Object.keys(secrets).length);
  const configured = Array.isArray(current.pixels) ? current.pixels.filter(isRecord).map((pixel) => ({
    id: typeof pixel.id === "string" ? pixel.id.trim() : "",
    name: typeof pixel.name === "string" ? pixel.name : "",
    status: pixel.status === "paused" ? "paused" as const : "active" as const,
  })).filter((pixel) => /^\d{5,30}$/.test(pixel.id)) : [];
  const pixels = (configured.length ? configured : legacyId ? [{ id: legacyId, name: `Pixel ${legacyId}`, status: "active" as const }] : [])
    .map((pixel) => ({ ...pixel, capi_token_saved: hasToken(pixel.id) }));
  const active = pixels.filter((pixel) => pixel.status === "active");
  return {
    has_active_pixel: active.length > 0,
    capi_configured: active.length > 0 && active.every((pixel) => pixel.capi_token_saved),
    pixels,
  };
}

// Pendências que impedem o rastreamento de funcionar, em texto para o agente.
export function setupIssues(setup: { trackingDomains: string[]; providers: string[]; hasActivePixel: boolean; capiConfigured: boolean; lastPageEventAt: string | null; lastOrderAt: string | null }) {
  const issues: string[] = [];
  if (!setup.trackingDomains.length) issues.push("Sem domínio de rastreamento: o tracker recusa todos os eventos da página até cadastrar um.");
  if (!setup.providers.length) issues.push("Nenhuma plataforma de checkout cadastrada no dashboard.");
  if (!setup.hasActivePixel) issues.push("Nenhum pixel ativo: as vendas não são enviadas para a Meta.");
  else if (!setup.capiConfigured) issues.push("Há pixel ativo sem token da Conversions API salvo.");
  if (!setup.lastPageEventAt) issues.push("Nenhum evento de página recebido ainda: confira se o script do tracker está instalado.");
  if (!setup.lastOrderAt) issues.push("Nenhuma venda recebida ainda: confira o webhook da plataforma.");
  return issues;
}
