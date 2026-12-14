import type { MetaInsight, Order } from "../types";

export interface DashboardFilters {
  accountId: string;
  productId: string;
  platform: string;
}

export const emptyDashboardFilters: DashboardFilters = { accountId: "", productId: "", platform: "" };

function belongsToInsight(order: Order, insight: MetaInsight) {
  return Boolean(
    (order.campaignId && (order.campaignId === insight.id || order.campaignId === insight.campaignId)) ||
    (order.adsetId && (order.adsetId === insight.id || order.adsetId === insight.adsetId)) ||
    (order.adId && (order.adId === insight.id || order.adId === insight.adId)) ||
    (insight.level === "campaign" && order.utmCampaign && order.utmCampaign.trim().toLocaleLowerCase() === insight.name.trim().toLocaleLowerCase()),
  );
}

export function isMetaAttributed(order: Order, insights: MetaInsight[]) {
  return order.utmSource?.trim().toLocaleLowerCase() === "meta" || insights.some((insight) => belongsToInsight(order, insight));
}

// UTMs presentes não garantem um vínculo com uma conta conhecida. Pedidos
// aprovados sem correspondência continuam visíveis no total do Resumo.
export function isUnattributedSale(order: Order, insights: MetaInsight[] = []) {
  return order.status === "approved" && !insights.some((insight) => belongsToInsight(order, insight));
}

export function filterOrders(orders: Order[], filters: DashboardFilters, insights: MetaInsight[] = []) {
  return orders.filter((order) => {
    if (filters.productId && order.productId !== filters.productId) return false;
    if (filters.platform === "meta" && !isMetaAttributed(order, insights)) return false;
    if (filters.platform && filters.platform !== "meta" && order.provider !== filters.platform) return false;
    if (filters.accountId) {
      const matched = insights.some((insight) => insight.adAccountId === filters.accountId && belongsToInsight(order, insight));
      if (!matched) return false;
    }
    return true;
  });
}

export function filterInsights(insights: MetaInsight[], filters: DashboardFilters, orders: Order[] = []) {
  return insights.filter((insight) => {
    if (filters.platform && filters.platform !== "meta") return false;
    if (filters.accountId && insight.adAccountId !== filters.accountId) return false;
    if (filters.productId) {
      const matched = orders.some((order) => order.productId === filters.productId && belongsToInsight(order, insight));
      if (!matched) return false;
    }
    return true;
  });
}
