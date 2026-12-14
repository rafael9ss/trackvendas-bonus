import { describe, expect, it } from "vitest";
import { hotmartAttributionCode, resolveHotmartAttribution } from "../../supabase/functions/_shared/hotmart-attribution";
import { normalizeAttribution, normalizeWebhook } from "../../supabase/functions/_shared/normalizers";

const code = "tvh0123456789abcdef01234567";
const context = { projectId: "dash2", code, transactionAt: "2026-10-05T12:41:58Z", now: "2026-10-05T12:44:00Z" };
const saved = { utm_source: "meta", utm_campaign: "Campanha", campaign_id: "120000000000001", adset_id: "120000000000002", ad_id: "120000000000003", fbc: "click-1" };
const visit = { project_id: "dash2", event_id: code, event_name: "page_view", event_time: "2026-10-05T12:00:00Z", expires_at: "2026-11-04T12:00:00Z", properties: { checkout_attribution: saved, checkout_touch_at: "2026-10-05T12:00:00Z" } };

describe("ponte Hotmart por visita exata", () => {
  it("recupera os três IDs e torna a venda atribuível à campanha correta", () => {
    const result = resolveHotmartAttribution({}, visit, context);
    expect(result).toMatchObject({ matched: true, attribution: saved });
  });
  it("lê somente códigos próprios das aliases documentadas", () => {
    for (const field of ["xcod", "xcode", "sck"]) expect(hotmartAttributionCode({ data: { purchase: { origin: { [field]: code } } } })).toBe(code);
    expect(hotmartAttributionCode({ data: { purchase: { origin: { xcod: "afiliado" } } } })).toBeUndefined();
    expect(hotmartAttributionCode({ data: { purchase: { transaction: "real-sale" } } })).toBeUndefined();
  });
  it("nunca cruza dashboards, visitas ou outros tipos de evento", () => {
    for (const patch of [{ project_id: "dash1" }, { event_id: "outra-visita" }, { event_name: "initiate_checkout" }])
      expect(resolveHotmartAttribution({}, { ...visit, ...patch }, context).matched).toBe(false);
  });
  it("recusa visita futura, vencida, antiga ou com data inválida", () => {
    for (const patch of [{ event_time: "2026-10-05T13:00:00Z" }, { expires_at: "2026-10-05T12:43:59Z" }, { event_time: "2026-09-01T12:00:00Z" }, { event_time: "invalid" }])
      expect(resolveHotmartAttribution({}, { ...visit, ...patch }, context).matched).toBe(false);
    expect(resolveHotmartAttribution({}, { ...visit, properties: { ...visit.properties, checkout_touch_at: "2026-09-01T12:00:00Z" } }, context).matched).toBe(false);
  });
  it("preserva dados explícitos e recusa IDs conflitantes", () => {
    expect(resolveHotmartAttribution({ utm_source: "facebook", fbc: "provider-click" }, visit, context).attribution).toMatchObject({ ...saved, utm_source: "facebook", fbc: "provider-click" });
    expect(resolveHotmartAttribution({ campaign_id: "outra-campanha" }, visit, context)).toEqual({ matched: false, attribution: { campaign_id: "outra-campanha" } });
  });
  it("não inventa campanha quando não há origem recuperável", () => {
    expect(resolveHotmartAttribution({}, null, context)).toEqual({ matched: false, attribution: {} });
    expect(resolveHotmartAttribution({}, { ...visit, properties: { ...visit.properties, checkout_attribution: { fbc: "cookie-only" } } }, context).matched).toBe(false);
  });
  it("mantém IDs explícitos da UTM enviada pelo usuário e entende o formato legado nome|ID", () => {
    expect(normalizeAttribution({ utm_campaign: "Campanha", campaign_id: saved.campaign_id, adset_id: saved.adset_id, ad_id: saved.ad_id })).toMatchObject({ campaign_id: saved.campaign_id, adset_id: saved.adset_id, ad_id: saved.ad_id });
    expect(normalizeAttribution({ utm_campaign: "Campanha|120000000000001", utm_medium: "Conjunto|120000000000002", utm_content: "Anúncio|120000000000003" })).toMatchObject({ utm_campaign: "Campanha", campaign_id: saved.campaign_id, adset_id: saved.adset_id, ad_id: saved.ad_id });
  });
  it("lê campos diretos de purchase.origin sem interferir na moeda", () => {
    const order = normalizeWebhook("hotmart", { data: { purchase: { transaction: "real-sale", status: "APPROVED", price: { value: 16, currency_value: "USD" }, origin: { campaign_id: saved.campaign_id } } } });
    expect(order).toMatchObject({ currency: "USD", attribution: { campaign_id: saved.campaign_id }, currencyConversionStatus: "missing_conversion" });
  });
});
