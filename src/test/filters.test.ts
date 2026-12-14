import { describe, expect, it } from "vitest";
import { filterInsights, filterOrders, isUnattributedSale } from "../lib/filters";
import type { MetaInsight, Order } from "../types";

const campaign: MetaInsight = {
  id: "campaign-1", projectId: "project-1", level: "campaign", status: "ACTIVE", name: "Campanha Meta", spendCents: 1000,
  impressions: 100, clicks: 10, pageViews: 8, initiatedCheckouts: 1, videoViews: 20, hookRate: 0.2, holdRate: 0.1, lastSyncAt: "2026-08-30T12:00:00Z",
};
const order = (provider: Order["provider"], source = "meta"): Order => ({
  id: provider, projectId: "project-1", provider, externalId: provider, productId: "product-1", productName: "Produto", status: "approved", paymentMethod: "pix", grossCents: 1000, feeCents: 0, netCents: 1000, buyerHash: provider, createdAt: "2026-08-30T12:00:00Z", campaignId: "campaign-1", utmSource: source,
});

describe("filtros de atribuição", () => {
  it("keeps approved sales with unresolved UTMs visible as unattributed", () => {
    const unresolved = { ...order("hotmart", "fb"), campaignId: undefined, utmCampaign: "unknown" };
    expect(isUnattributedSale(unresolved, [campaign])).toBe(true);
    expect(isUnattributedSale(order("hotmart"), [campaign])).toBe(false);
    expect(isUnattributedSale({ ...unresolved, status: "pending" }, [campaign])).toBe(false);
  });
  it("trata Meta como origem atribuída, não como provider de checkout", () => {
    expect(filterOrders([order("payt"), { ...order("vega", "google"), campaignId: undefined }], { accountId: "", productId: "", platform: "meta" }, [campaign]).map((item) => item.id)).toEqual(["payt"]);
  });

  it("filtra insights por plataforma e pedidos por produto", () => {
    expect(filterInsights([campaign], { accountId: "", productId: "product-1", platform: "meta" }, [order("payt")])).toHaveLength(1);
    expect(filterOrders([order("payt")], { accountId: "", productId: "other", platform: "" }, [campaign])).toHaveLength(0);
  });
});
