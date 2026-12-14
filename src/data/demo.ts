import type { AdAccount, DailyPoint, EventLog, Integration, MetaInsight, Order, Product, Project } from "../types";

// Demo ancorada no relógio real: pedidos e insights ficam sempre "recentes", então os
// filtros de período e o gráfico de performance diária demonstram de verdade.
const now = new Date();
const isoMinutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
const saoPauloDateKey = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(date);
const DEMO_DAYS = 7;

export const demoProjects: Project[] = [
  {
    id: "project-main",
    name: "Operação Principal",
    slug: "principal",
    publicKey: "tv_pub_demo_principal",
    webhookToken: "tv_hook_demo_principal",
    trackingStartAt: "2026-08-01T03:00:00.000Z",
    currency: "BRL",
    timezone: "America/Sao_Paulo",
    metaTaxRateBps: 0,
    ticketMedioCents: 3790,
    trackingDomains: ["meudominio.com"],
    checkoutDomains: ["pay.hotmart.com", "checkout.payt.com.br", "pay.meudominio.com"],
  },
  {
    id: "project-segunda",
    name: "Segunda Operação",
    slug: "segunda-operacao",
    publicKey: "tv_pub_demo_segunda",
    webhookToken: "tv_hook_demo_segunda",
    trackingStartAt: "2026-08-10T03:00:00.000Z",
    currency: "BRL",
    timezone: "America/Sao_Paulo",
    metaTaxRateBps: 0,
    trackingDomains: ["segunda.meudominio.com"],
    checkoutDomains: ["pay.meudominio.com", "checkout.payt.com.br"],
  },
];

export const demoProducts: Product[] = [
  { id: "prod-1", projectId: "project-main", provider: "payt", externalId: "payt-curso", name: "Curso Principal", unitCostCents: 190 },
  { id: "prod-2", projectId: "project-main", provider: "hotmart", externalId: "hotmart-guia", name: "Guia Avançado", unitCostCents: 390 },
  { id: "prod-3", projectId: "project-main", provider: "vega", externalId: "vega-orderbump", name: "Pack de Atualizações", unitCostCents: 90 },
  { id: "prod-4", projectId: "project-segunda", provider: "wiapy", externalId: "wiapy-secundaria", name: "Oferta Secundária", unitCostCents: 250 },
];

export const demoAdAccounts: AdAccount[] = [
  { id: "account-demo", projectId: "project-main", externalId: "act_demo", name: "Conta Meta demo", active: true },
];

const campaigns = [
  ["120000000000000001", "C01 | Público aberto | Vendas", 384200, 516_420, 10_846, 31, 18.2, 8.9],
  ["120000000000000002", "C02 | Guia | Advantage+", 292580, 398_120, 8_234, 22, 21.5, 10.1],
  ["120000000000000003", "C03 | Criativos vencedores", 187940, 261_340, 5_891, 17, 24.1, 11.8],
  ["120000000000000004", "C04 | Remarketing 14D", 91400, 84_920, 2_771, 11, 16.9, 7.8],
  ["120000000000000005", "C05 | Teste Hooks", 58620, 112_830, 2_019, 4, 28.7, 13.4],
] as const;

// Uma linha por campanha POR DIA nos últimos DEMO_DAYS — os totais das campanhas
// batem com os números de antes, mas agora distribuídos ao longo dos dias.
const dayWeights = Array.from({ length: DEMO_DAYS }, (_, i) => 0.9 + 0.22 * Math.sin(i * 1.3));
const weightSum = dayWeights.reduce((a, b) => a + b, 0);
export const demoInsights: MetaInsight[] = campaigns.flatMap((item, index) =>
  Array.from({ length: DEMO_DAYS }, (_, day) => {
    const share = dayWeights[day] / weightSum;
    const date = new Date(now.getTime() - (DEMO_DAYS - 1 - day) * 86_400_000);
    return {
      id: item[0],
      projectId: "project-main",
      level: "campaign" as const,
      status: (index === 4 ? "PAUSED" : "ACTIVE") as MetaInsight["status"],
      name: item[1],
      spendCents: Math.round(item[2] * share),
      impressions: Math.round(item[3] * share),
      clicks: Math.round(item[4] * share),
      pageViews: Math.round(item[4] * 0.76 * share),
      initiatedCheckouts: Math.round(item[5] * share),
      videoViews: Math.round(item[3] * 0.33 * share),
      hookRate: item[6] / 100,
      holdRate: item[7] / 100,
      lastSyncAt: isoMinutesAgo(3),
      insightDate: saoPauloDateKey(date),
      adAccountId: "account-demo",
      adAccountName: "Conta Meta demo",
    };
  }),
);

const statuses = ["approved", "approved", "approved", "pending", "approved", "refunded", "approved", "approved", "chargeback", "approved"] as const;
const providers = ["payt", "vega", "hotmart", "wiapy"] as const;
const productNames = ["Curso Principal", "Guia Avançado", "Pack de Atualizações"];

export const demoOrders: Order[] = Array.from({ length: 86 }, (_, index) => {
  const campaign = campaigns[index % campaigns.length];
  const status = statuses[index % statuses.length];
  const provider = providers[index % providers.length];
  const gross = [2990, 4790, 6790, 9700][index % 4];
  // Algumas vendas chegam sem rastreio (Instagram, link sem UTM, checkout reaberto).
  const organic = index % 19 === 4;
  return {
    id: `order-${index + 1}`,
    projectId: "project-main",
    provider,
    externalId: `${provider.toUpperCase()}-${9281 + index}`,
    productId: `prod-${(index % 3) + 1}`,
    productName: productNames[index % productNames.length],
    status,
    paymentMethod: index % 3 === 0 ? "pix" : index % 3 === 1 ? "credit_card" : "boleto",
    grossCents: gross,
    feeCents: Math.round(gross * 0.084),
    netCents: Math.round(gross * 0.916),
    buyerHash: `sha256-demo-${index % 73}`,
    countryCode: index % 17 === 0 ? undefined : ["BR", "BR", "US", "BR", "PT", "US", "MX", "ES", "GB", "CA", "BR", "AR", "DE", "AU"][index % 14],
    createdAt: isoMinutesAgo(index * 132 + 18),
    approvedAt: status === "approved" ? isoMinutesAgo(index * 132 + 12) : undefined,
    utmSource: organic ? undefined : "meta",
    utmMedium: organic ? undefined : `Conjunto ${String.fromCharCode(65 + (index % 4))}`,
    utmCampaign: organic ? undefined : campaign[1],
    utmContent: organic ? undefined : `Criativo ${(index % 8) + 1}`,
    utmTerm: organic ? undefined : index % 2 ? "instagram_reels" : "facebook_feed",
    campaignId: organic ? undefined : campaign[0],
    adsetId: organic ? undefined : `adset-${index % 12}`,
    adId: organic ? undefined : `ad-${index % 28}`,
    placement: organic ? undefined : index % 2 ? "instagram_reels" : "facebook_feed",
  };
});

export const demoIntegrations: Integration[] = [
  { id: "i-meta", projectId: "project-main", kind: "meta", name: "Meta Ads", status: "connected", lastEventAt: isoMinutesAgo(3), detail: "2 contas de anúncio" },
  { id: "i-pixel", projectId: "project-main", kind: "pixel", name: "Pixel + CAPI", status: "connected", lastEventAt: isoMinutesAgo(1), detail: "Qualidade 8,7/10" },
  { id: "i-payt", projectId: "project-main", kind: "payt", name: "Payt", status: "connected", lastEventAt: isoMinutesAgo(7), detail: "Postback V1" },
  { id: "i-vega", projectId: "project-main", kind: "vega", name: "Vega Checkout", status: "connected", lastEventAt: isoMinutesAgo(22), detail: "Webhooks 1.0" },
  { id: "i-wiapy", projectId: "project-main", kind: "wiapy", name: "Wiapy", status: "attention", lastEventAt: isoMinutesAgo(840), detail: "Token precisa ser validado" },
  { id: "i-hotmart", projectId: "project-main", kind: "hotmart", name: "Hotmart", status: "connected", lastEventAt: isoMinutesAgo(48), detail: "Webhook 2.0" },
  { id: "i-mundipay", projectId: "project-main", kind: "mundipay", name: "MundiPay", status: "attention", detail: "Aguardando evento autenticado" },
  { id: "i-xpag", projectId: "project-main", kind: "xpag", name: "XPag", status: "attention", detail: "Aguardando evento do checkout" },
];

const eventNames = ["PageView", "ViewContent", "InitiateCheckout", "PURCHASE_APPROVED", "Purchase", "purchase.updated"];
export const demoEvents: EventLog[] = Array.from({ length: 24 }, (_, index) => ({
  id: `event-${index}`,
  projectId: "project-main",
  occurredAt: isoMinutesAgo(index * 21 + 2),
  source: index % 5 === 0 ? "hotmart" : index % 4 === 0 ? "payt" : index % 3 === 0 ? "tracker" : "meta",
  event: eventNames[index % eventNames.length],
  status: index === 7 ? "failed" : index === 13 ? "processing" : "success",
  page: index % 3 === 0 ? "Curso Principal" : "Guia Avançado",
  externalId: `evt_${928001 + index}`,
  message: index === 7 ? "Meta retornou código 500. Nova tentativa agendada." : undefined,
}));

export const demoDaily: DailyPoint[] = [
  ["21 ago", 79800, 45100, 17], ["22 ago", 94400, 51810, 21], ["23 ago", 107300, 62700, 24],
  ["24 ago", 86100, 48300, 19], ["25 ago", 128700, 70300, 28], ["26 ago", 116900, 66400, 26],
  ["Hoje", 139400, 77500, 31],
].map(([date, revenue, spend, orders]) => ({ date: String(date), revenueCents: Number(revenue), spendCents: Number(spend), orders: Number(orders) }));
