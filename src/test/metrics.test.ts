import { describe, expect, it } from "vitest";
import { calculateMetrics, enrichInsight, summarizeOrderStatuses } from "../lib/metrics";
import type { MetaInsight, Order } from "../types";

const insight: MetaInsight = {
  id: "campaign-1", projectId: "project-1", level: "campaign", status: "ACTIVE", name: "Campanha",
  spendCents: 10_000, impressions: 10_000, clicks: 100, pageViews: 80, initiatedCheckouts: 10,
  videoViews: 2_000, hookRate: 0.2, holdRate: 0.1, lastSyncAt: "2026-08-27T12:00:00Z",
};

function order(status: Order["status"], grossCents: number, netCents: number, buyerHash = "buyer-1"): Order {
  return { id: crypto.randomUUID(), projectId: "project-1", provider: "payt", externalId: crypto.randomUUID(), productId: "product-1", productName: "Produto", status, paymentMethod: "pix", grossCents, feeCents: grossCents - netCents, netCents, buyerHash, createdAt: "2026-08-27T12:00:00Z", campaignId: "campaign-1" };
}

describe("métricas financeiras", () => {
  it("mantém visível uma venda que saiu de pendente para cancelada sem contá-la como receita", () => {
    const waiting = order("pending", 8_073, 7_571);
    const canceled = { ...waiting, status: "canceled" as const };
    const statuses = summarizeOrderStatuses([canceled]);
    expect(statuses).toMatchObject({ pendingOrders: 0, pendingCents: 0, unpaidOrders: 1, unpaidCents: 7_571, unpaidByStatus: { canceled: 1 } });
    expect(calculateMetrics([canceled], [])).toMatchObject({ approvedOrders: 0, grossCents: 0 });
  });

  it("mostra também pedidos expirados, recusados e abandonados entre os não concluídos", () => {
    const statuses = summarizeOrderStatuses([order("expired", 100, 90), order("refused", 200, 180), order("abandoned", 300, 270)]);
    expect(statuses).toMatchObject({ unpaidOrders: 3, unpaidCents: 540, unpaidByStatus: { expired: 1, refused: 1, abandoned: 1 } });
  });
  it("remove reembolsos e chargebacks; Faturamento Bruto = recebimento do produtor", () => {
    const metrics = calculateMetrics([order("approved", 20_000, 18_000), order("refunded", 20_000, 18_000), order("chargeback", 30_000, 27_000), order("pending", 5_000, 4_500)], [insight]);
    // grossCents (Faturamento Bruto UTMify) = Σ net do produtor = 18.000; o que o cliente
    // pagou (20.000) fica em customerPaidCents. pendente/reembolso/chargeback = líquido.
    expect(metrics).toMatchObject({ approvedOrders: 1, grossCents: 18_000, customerPaidCents: 20_000, netCents: 18_000, refundedCents: 18_000, chargebackCents: 27_000, pendingCents: 4_500, profitCents: 8_000 });
    expect(metrics.roas).toBe(1.8); // 18.000 (recebido) ÷ 10.000 gasto
    expect(metrics.roi).toBe(1.8);
  });

  it("retorna N/A lógico para divisões por zero", () => {
    const metrics = calculateMetrics([], []);
    expect(metrics.roas).toBeNull(); expect(metrics.roi).toBeNull(); expect(metrics.margin).toBeNull(); expect(metrics.cpaCents).toBeNull(); expect(metrics.arpuCents).toBeNull();
  });

  it("desconta o imposto de mídia da RECEITA, não do denominador (modelo UTMify)", () => {
    const metrics = calculateMetrics([order("approved", 20_000, 18_000)], [insight], 1_000);
    expect(metrics.mediaTaxCents).toBe(1_000);
    expect(metrics.totalAdCostCents).toBe(11_000);
    expect(metrics.grossCents).toBe(18_000); // Faturamento Bruto = recebido do produtor
    // Líquido = Bruto − imposto de mídia = 18.000 − 1.000 = 17.000
    expect(metrics.netCents).toBe(17_000);
    expect(metrics.profitCents).toBe(7_000); // líquido − gasto cru
    expect(metrics.cpaCents).toBe(10_000); // gasto cru ÷ vendas, sem imposto
    expect(metrics.roas).toBeCloseTo(18_000 / 10_000); // recebido ÷ gasto cru
    expect(metrics.roi).toBeCloseTo(17_000 / 10_000); // líquido ÷ gasto cru
  });

  it("calcula lucro com repasse Hotmart convertido e gasto da Meta já em BRL", () => {
    const hotmart = { ...order("approved", 0, 8_806), feeCents: 0, currency: "COP", nativeGrossAmount: 69_467, reportedGrossCents: null };
    const usdSpend = { ...insight, spendCents: 8_259 };
    const metrics = calculateMetrics([hotmart], [usdSpend], 800);
    expect(metrics).toMatchObject({ grossCents: 8_806, customerPaidCents: null, spendCents: 8_259, mediaTaxCents: 661, netCents: 8_145, profitCents: -114 });
  });

  it("Faturamento Bruto = recebimento do produtor, não o que o cliente pagou (conta real)", () => {
    // Conta "Preciso-recuperação fiscal" hoje: 3 vendas, cliente pagou R$ 224,37,
    // produtor recebeu R$ 210,18, gasto R$ 125,18, imposto 14%. UTMify: Bruto 210,18 /
    // Líquido 192,65 / ROAS 1,68 / ROI 1,54 / CPA 41,73.
    const c = { ...insight, spendCents: 125_18 };
    const orders = [
      order("approved", 44_91, 41_67, "b1"),
      order("approved", 134_55, 126_84, "b2"),
      order("approved", 44_91, 41_67, "b3"),
    ];
    const m = calculateMetrics(orders, [c], 1_400);
    expect(m.customerPaidCents).toBe(224_37);
    expect(m.grossCents).toBe(210_18); // recebido do produtor
    expect(m.mediaTaxCents).toBe(1_753); // round(12518 × 14%)
    expect(m.netCents).toBe(192_65); // 210,18 − 17,53
    expect(m.roas).toBeCloseTo(1.679, 2); // → 1,68
    expect(m.roi).toBeCloseTo(1.539, 2); // → 1,54
    expect(m.cpaCents).toBe(41_73); // 125,18 ÷ 3
  });

  it("bate número por número com a conta real da UTMify", () => {
    // Resumo real: Bruto 371,06 / Gasto 129,02 / Imposto 18,06 / Líquido 353,00 /
    // Lucro 223,98 / ROAS 2,88 / ROI 2,74 / Margem 63,45% / CPA 32,26 / ARPU 88,25.
    const big = { ...insight, spendCents: 129_02 };
    const orders = [
      order("approved", 100_00, 100_00, "b1"), order("approved", 100_00, 100_00, "b2"),
      order("approved", 90_00, 90_00, "b3"), order("approved", 81_06, 81_06, "b4"),
    ];
    const m = calculateMetrics(orders, [big], 1_400);
    expect(m.grossCents).toBe(371_06);
    expect(m.mediaTaxCents).toBe(1_806); // round(12902 × 14%)
    expect(m.netCents).toBe(353_00); // 371,06 − 18,06
    expect(m.profitCents).toBe(223_98); // 353,00 − 129,02
    expect(m.roas).toBeCloseTo(2.876, 2); // → 2,88
    expect(m.roi).toBeCloseTo(2.736, 2); // → 2,74
    expect(m.margin).toBeCloseTo(0.6345, 3); // → 63,45%
    expect(m.cpaCents).toBe(32_26); // 129,02 ÷ 4, SEM imposto
    expect(m.arpuCents).toBe(88_25); // 353,00 ÷ 4
  });

  it("atribui por ID da Meta e ignora venda com o mesmo nome mas outro ID", () => {
    const valid = order("approved", 20_000, 18_000);
    const fallbackOnly = { ...order("approved", 50_000, 45_000), campaignId: undefined, utmCampaign: "Campanha" };
    const enriched = enrichInsight(insight, [valid, fallbackOnly]);
    expect(enriched.sales).toBe(1); expect(enriched.revenueCents).toBe(18_000); expect(enriched.customerPaidCents).toBe(20_000); expect(enriched.cpaCents).toBe(10_000);
  });

  it("linha da tabela Meta: Faturamento Bruto = recebido; ROAS/ROI usam gasto cru", () => {
    const enriched = enrichInsight(insight, [order("approved", 20_000, 18_000)], 1_000);
    expect(enriched.revenueCents).toBe(18_000); // recebido do produtor
    expect(enriched.netRevenueCents).toBe(17_000); // 18.000 − 1.000 imposto
    expect(enriched.roas).toBeCloseTo(18_000 / 10_000); // recebido ÷ gasto cru
    expect(enriched.roi).toBeCloseTo(17_000 / 10_000); // líquido ÷ gasto cru
    expect(enriched.cpaCents).toBe(10_000); // sem imposto
    expect(enriched.roasWithTax).toBeCloseTo(18_000 / 11_000); // variante c/ imposto
  });
});
