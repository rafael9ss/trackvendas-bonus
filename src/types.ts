export type SaleStatus =
  | "pending"
  | "approved"
  | "refused"
  | "canceled"
  | "expired"
  | "refunded"
  | "chargeback"
  | "abandoned";

export type TrackingEvent = "page_view" | "view_content" | "initiate_checkout" | "purchase";
export type Provider = "payt" | "vega" | "wiapy" | "hotmart" | "mundipay" | "xpag";
export type IntegrationKind = Provider | "meta" | "pixel";

export interface Project {
  metaProfileId?: string;
  id: string;
  name: string;
  slug: string;
  publicKey: string;
  webhookToken: string;
  trackingStartAt: string;
  currency: "BRL";
  timezone: "America/Sao_Paulo";
  metaTaxRateBps: number;
  ticketMedioCents?: number;
  defaultAdAccountId?: string;
  defaultProductId?: string;
  trackingDomains: string[];
  checkoutDomains: string[];
}

export interface Product {
  id: string;
  projectId: string;
  provider: Provider;
  externalId: string;
  name: string;
  unitCostCents: number;
}

export interface AdAccount {
  id: string;
  projectId: string;
  externalId: string;
  name: string;
  currency?: string;
  active: boolean;
  lastSyncAt?: string;
}

export interface MetaMetricSnapshot {
  id: string;
  projectId: string;
  level: string;
  externalId: string;
  name: string;
  periodStart: string;
  periodEnd: string;
  capturedAt: string;
  spendCents: number;
  revenueCents: number;
  netRevenueCents: number;
  sales: number;
  roas: number | null;
  roi: number | null;
}

export interface MetaBudgetChangeSnapshot {
  id: string;
  projectId: string;
  level: "campaign" | "adset";
  externalId: string;
  name: string;
  changedAt: string;
  periodStart: string;
  periodEnd: string;
  budgetBeforeCents: number | null;
  budgetAfterCents: number;
  spendCents: number;
  profitCents: number;
  sales: number;
  roi: number | null;
}

export interface Order {
  id: string;
  projectId: string;
  provider: Provider;
  externalId: string;
  productId: string;
  productName: string;
  status: SaleStatus;
  paymentMethod: "pix" | "boleto" | "credit_card" | "other";
  grossCents: number;
  reportedGrossCents?: number | null;
  currency?: string;
  nativeGrossAmount?: number;
  currencyConversionStatus?: "converted" | "missing_conversion";
  feeCents: number;
  netCents: number;
  buyerHash: string;
  countryCode?: string;
  createdAt: string;
  approvedAt?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
  campaignId?: string;
  adsetId?: string;
  adId?: string;
  placement?: string;
}

export interface MetaInsight {
  id: string;
  projectId: string;
  level: "account" | "campaign" | "adset" | "ad";
  status: "ACTIVE" | "PAUSED" | "UNKNOWN";
  name: string;
  campaignId?: string;
  adsetId?: string;
  adId?: string;
  adAccountId?: string;
  adAccountName?: string;
  adAccountCurrency?: string;
  spendCents: number;
  reach?: number;
  frequency?: number;
  impressions: number;
  clicks: number;
  totalClicks?: number;
  linkClicks?: number;
  pageViews: number;
  viewContent?: number;
  initiatedCheckouts: number;
  videoViews: number;
  thruPlays?: number;
  video25Views?: number;
  video50Views?: number;
  video75Views?: number;
  video95Views?: number;
  video100Views?: number;
  hookRate: number;
  holdRate: number;
  lastSyncAt: string;
  insightDate?: string;
  dailyBudgetCents?: number;
}

export interface Integration {
  id: string;
  projectId: string;
  kind: IntegrationKind;
  name: string;
  status: "connected" | "attention" | "disconnected";
  lastEventAt?: string;
  detail: string;
  config?: Record<string, unknown>;
}

export interface EventLog {
  id: string;
  projectId: string;
  occurredAt: string;
  source: IntegrationKind | "tracker";
  event: string;
  status: "success" | "failed" | "processing";
  page?: string;
  externalId?: string;
  message?: string;
}

export interface DailyPoint {
  date: string;
  revenueCents: number;
  spendCents: number;
  orders: number;
}

export interface DashboardMetrics {
  approvedOrders: number;
  pendingOrders: number;
  grossCents: number;
  customerPaidCents: number | null;
  netCents: number;
  pendingCents: number;
  refundedCents: number;
  chargebackCents: number;
  spendCents: number;
  mediaTaxCents: number;
  totalAdCostCents: number;
  profitCents: number;
  roas: number | null;
  roi: number | null;
  margin: number | null;
  cpaCents: number | null;
  arpuCents: number | null;
}

export interface DateFilter {
  key: "today" | "7d" | "30d" | "custom";
  label: string;
}
