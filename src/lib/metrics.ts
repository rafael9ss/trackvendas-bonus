import type { DashboardMetrics, MetaInsight, Order } from "../types";

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const reportedGross = (order: Order) => order.reportedGrossCents === undefined
  ? (order.currency && order.currency !== "BRL" ? null : order.grossCents)
  : order.reportedGrossCents;
const sumReportedGross = (orders: Order[]) => {
  const amounts = orders.map(reportedGross);
  return amounts.some((amount) => amount === null) ? null : sum(amounts as number[]);
};

export function summarizeOrderStatuses(orders: Order[]) {
  const unpaidByStatus = { canceled: 0, expired: 0, refused: 0, abandoned: 0 };
  let pendingCents = 0;
  let pendingOrders = 0;
  let unpaidCents = 0;
  let unpaidOrders = 0;
  let refundedCents = 0;
  let chargebackCents = 0;

  for (const order of orders) {
    if (order.status === "pending") {
      pendingCents += order.netCents;
      pendingOrders += 1;
    } else if (order.status === "canceled" || order.status === "expired" || order.status === "refused" || order.status === "abandoned") {
      unpaidCents += order.netCents;
      unpaidOrders += 1;
      unpaidByStatus[order.status] += 1;
    } else if (order.status === "refunded") {
      refundedCents += order.netCents;
    } else if (order.status === "chargeback") {
      chargebackCents += order.netCents;
    }
  }

  return { pendingCents, pendingOrders, unpaidCents, unpaidOrders, unpaidByStatus, refundedCents, chargebackCents };
}

export function calculateMetrics(orders: Order[], insights: MetaInsight[], metaTaxRateBps = 0): DashboardMetrics {
  const approved = orders.filter((order) => order.status === "approved");
  const pending = orders.filter((order) => order.status === "pending");
  const refunded = orders.filter((order) => order.status === "refunded");
  const chargebacks = orders.filter((order) => order.status === "chargeback");
  const campaignInsights = insights.filter((insight) => insight.level === "campaign");

  // "Faturamento Bruto" no modelo UTMify é o
  // RECEBIMENTO DO PRODUTOR — o que cai pra você depois da taxa do checkout, não o que
  // o cliente pagou. Ex.: cliente paga R$ 44,91, você recebe R$ 41,67 → "bruto" = 41,67.
  const grossCents = sum(approved.map((order) => order.netCents));
  const customerPaidCents = sumReportedGross(approved);
  const spendCents = sum(campaignInsights.map((insight) => insight.spendCents));
  const mediaTaxCents = Math.round(spendCents * Math.max(0, metaTaxRateBps) / 10000);
  const totalAdCostCents = spendCents + mediaTaxCents;
  // Faturamento Líquido = Faturamento Bruto − imposto de mídia. O imposto sai da RECEITA,
  // nunca entra no denominador de ROAS/ROI/CPA.
  const netCents = grossCents - mediaTaxCents;
  const profitCents = netCents - spendCents;
  const distinctBuyers = new Set(approved.map((order) => order.buyerHash)).size;

  return {
    approvedOrders: approved.length,
    pendingOrders: pending.length,
    grossCents,
    customerPaidCents,
    netCents,
    // Valores por status = LÍQUIDO recebido (bruto − taxa de checkout), igual à UTMify:
    // "Vendas Pendentes" da UTMify mostra o líquido, não o bruto.
    pendingCents: sum(pending.map((order) => order.netCents)),
    refundedCents: sum(refunded.map((order) => order.netCents)),
    chargebackCents: sum(chargebacks.map((order) => order.netCents)),
    spendCents,
    mediaTaxCents,
    totalAdCostCents,
    profitCents,
    // Modelo UTMify (os números do Resumo fecham com ela):
    // ROAS = bruto ÷ gasto CRU; ROI = líquido ÷ gasto CRU; CPA = gasto CRU ÷ vendas.
    // O imposto de mídia já foi descontado da receita (netCents) — não entra aqui de novo.
    roas: spendCents > 0 ? grossCents / spendCents : null,
    roi: spendCents > 0 ? netCents / spendCents : null,
    margin: netCents > 0 ? profitCents / netCents : null,
    cpaCents: approved.length > 0 ? Math.round(spendCents / approved.length) : null,
    arpuCents: distinctBuyers > 0 ? Math.round(netCents / distinctBuyers) : null,
  };
}

export function enrichInsight(insight: MetaInsight, orders: Order[], metaTaxRateBps = 0) {
  const attributed = orders.filter((order) => {
    if (insight.level === "campaign") return order.campaignId === insight.id;
    if (insight.level === "adset") return order.adsetId === insight.id;
    if (insight.level === "ad") return order.adId === insight.id;
    return false;
  });
  const approved = attributed.filter((order) => order.status === "approved");
  const pending = attributed.filter((order) => order.status === "pending");
  // Faturamento Bruto (UTMify) = recebimento do produtor (bruto − taxa de checkout).
  const revenue = sum(approved.map((order) => order.netCents));
  const customerPaid = sumReportedGross(approved);
  const mediaTaxCents = Math.round(insight.spendCents * Math.max(0, metaTaxRateBps) / 10000);
  const totalAdCostCents = insight.spendCents + mediaTaxCents;
  // Faturamento Líquido = Faturamento Bruto − imposto de mídia.
  const net = revenue - mediaTaxCents;
  const profit = net - insight.spendCents;

  return {
    ...insight,
    sales: approved.length,
    pendingSales: pending.length,
    pendingCents: sum(pending.map((order) => order.netCents)), // líquido, igual à UTMify
    revenueCents: revenue,
    customerPaidCents: customerPaid,
    netRevenueCents: net,
    profitCents: profit,
    mediaTaxCents,
    totalAdCostCents,
    cpaCents: approved.length > 0 ? Math.round(insight.spendCents / approved.length) : null,
    // ROAS/ROI usam gasto CRU (modelo UTMify). `roasWithTax` fica como variante c/ imposto.
    roasMeta: insight.spendCents > 0 ? revenue / insight.spendCents : null,
    roasWithTax: totalAdCostCents > 0 ? revenue / totalAdCostCents : null,
    roas: insight.spendCents > 0 ? revenue / insight.spendCents : null,
    roi: insight.spendCents > 0 ? net / insight.spendCents : null,
    roiUtmify: totalAdCostCents > 0 ? net / totalAdCostCents : null, // variante c/ imposto, paralela a roasWithTax
    margin: net > 0 ? profit / net : null,
    linkClicks: insight.linkClicks ?? insight.clicks,
    totalClicks: insight.totalClicks ?? insight.clicks,
    cpcCents: (insight.linkClicks ?? insight.clicks) > 0 ? Math.round(insight.spendCents / (insight.linkClicks ?? insight.clicks)) : null,
    cpvCents: insight.pageViews > 0 ? Math.round(insight.spendCents / insight.pageViews) : null,
    cpmCents: insight.impressions > 0 ? Math.round((insight.spendCents / insight.impressions) * 1000) : null,
    ctr: insight.impressions > 0 ? (insight.linkClicks ?? insight.clicks) / insight.impressions : null,
    cpiCents:
      insight.initiatedCheckouts > 0
        ? Math.round(insight.spendCents / insight.initiatedCheckouts)
        : null,
    costPerPurchaseCents: approved.length > 0 ? Math.round(insight.spendCents / approved.length) : null,
    conversionRate: (insight.linkClicks ?? insight.clicks) > 0 ? approved.length / (insight.linkClicks ?? insight.clicks) : null,
  };
}

export const formatMoney = (cents: number | null, compact = false) => {
  if (cents === null) return "N/A";
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    notation: compact ? "compact" : "standard",
    maximumFractionDigits: compact ? 1 : 2,
  }).format(cents / 100);
};

export const formatRatio = (value: number | null) =>
  value === null ? "N/A" : value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const formatPercent = (value: number | null) =>
  value === null ? "N/A" : `${(value * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
