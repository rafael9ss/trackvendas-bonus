import { describe, expect, it } from "vitest";
import { normalizeWebhook } from "../../supabase/functions/_shared/normalizers";

const paid = {
  event: "checkout.paid", sent_at: "2026-10-21T14:32:08-03:00",
  order: { id: 8185, reference: "pr_5521", status: "paid", amount: 197, currency: "BRL", fee: 9.85, net: 187.15, method: "PIX", created_at: "2026-10-21 14:30:11", paid_at: "2026-10-21 14:32:07" },
  product: { id: 1069, name: "Curso de Demonstração" }, tracking: { utm_source: "facebook", utm_campaign: "120000000000100006" },
};
describe("checkout XPag", () => {
  it("normaliza a venda e a hora original em uma tentativa posterior", () => {
    const order = normalizeWebhook("xpag", paid);
    expect(order).toMatchObject({ externalId: "pr_5521", status: "approved", xpagState: "confirmed", grossCents: 19700, feeCents: 985, netCents: 18715, productName: "Curso de Demonstração", transactionAt: "2026-10-21T17:30:11.000Z", approvedAt: "2026-10-21T17:32:07.000Z" });
    expect(order.attribution.utm_source).toBe("facebook");
  });
  it("não aceita valores inconsistentes ou eventos desconhecidos", () => {
    expect(() => normalizeWebhook("xpag", { ...paid, order: { ...paid.order, net: 197 } })).toThrow();
    expect(() => normalizeWebhook("xpag", { ...paid, event: "checkout.other" })).toThrow();
  });
  it("não converte moedas estrangeiras como reais", () => {
    const order = normalizeWebhook("xpag", { ...paid, order: { ...paid.order, currency: "MXN" } });
    expect(order).toMatchObject({ grossCents: 0, currencyConversionStatus: "missing_conversion", nativeGrossAmount: 197 });
  });
});
