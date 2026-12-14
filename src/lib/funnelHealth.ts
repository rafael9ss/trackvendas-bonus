import { formatMoney, formatPercent } from "./metrics";

export type HealthTier = "green" | "yellow" | "red" | "unknown";

export interface HealthMetric {
  key: string;
  label: string;
  formatted: string;
  tier: HealthTier;
  hint?: string;
}

// Estrutura mínima que qualquer linha do Meta Ads (conta/campanha/conjunto/anúncio)
// já tem depois de passar por enrichInsight — sem importar o tipo MetaRow direto
// pra não acoplar essa lib à página.
interface FunnelHealthInput {
  spendCents: number;
  pageViews: number;
  initiatedCheckouts: number;
  sales: number;
  ctr: number | null;
  cpmCents: number | null;
  cpcCents: number | null;
  cpvCents: number | null;
  cpiCents: number | null;
}

const ratio = (part: number, whole: number) => (whole > 0 ? part / whole : null);

function binaryTier(value: number | null, minGood: number): HealthTier {
  if (value === null) return "unknown";
  return value >= minGood ? "green" : "red";
}

function binaryCostTier(value: number | null, maxGood: number | null): HealthTier {
  if (value === null || maxGood === null) return "unknown";
  return value <= maxGood ? "green" : "red";
}

function tieredCostTier(value: number | null, green: number, red: number): HealthTier {
  if (value === null) return "unknown";
  if (value < green) return "green";
  if (value <= red) return "yellow";
  return "red";
}

function tieredRateTier(value: number | null, red: number, yellow: number): HealthTier {
  if (value === null) return "unknown";
  if (value < red) return "red";
  if (value <= yellow) return "yellow";
  return "green";
}

// ticketMedioCents null/undefined = ainda não configurado neste dashboard —
// CPV e Custo por IC (que dependem dele) ficam "unknown" até o valor ser definido.
export function evaluateFunnelHealth(row: FunnelHealthInput, ticketMedioCents: number | null | undefined): HealthMetric[] {
  const ticket = ticketMedioCents && ticketMedioCents > 0 ? ticketMedioCents : null;
  const checkoutRate = ratio(row.initiatedCheckouts, row.pageViews);
  const buyerRate = ratio(row.sales, row.pageViews);
  const pageConversion = ratio(row.sales, row.initiatedCheckouts);
  const cpvMax = ticket ? ticket * 0.04 : null;
  const cpiMax = ticket ? ticket * 0.25 : null;

  return [
    { key: "ctr", label: "CTR", formatted: formatPercent(row.ctr), tier: binaryTier(row.ctr, 0.015), hint: "Mínimo 1,5%" },
    { key: "cpm", label: "CPM", formatted: formatMoney(row.cpmCents), tier: tieredCostTier(row.cpmCents, 3500, 6000), hint: "Verde <R$35 · Amarelo R$35–60 · Vermelho >R$60" },
    { key: "cpc", label: "CPC", formatted: formatMoney(row.cpcCents), tier: tieredCostTier(row.cpcCents, 120, 200), hint: "Verde <R$1,20 · Amarelo R$1,20–2,00 · Vermelho >R$2,00" },
    { key: "cpv", label: "CPV", formatted: formatMoney(row.cpvCents), tier: binaryCostTier(row.cpvCents, cpvMax), hint: ticket ? `Máximo ${formatMoney(cpvMax)} (4% do ticket)` : "Defina o ticket médio" },
    { key: "cpi", label: "Custo p/ IC", formatted: formatMoney(row.cpiCents), tier: binaryCostTier(row.cpiCents, cpiMax), hint: ticket ? `Máximo ${formatMoney(cpiMax)} (25% do ticket)` : "Defina o ticket médio" },
    { key: "checkoutRate", label: "% Checkout", formatted: formatPercent(checkoutRate), tier: tieredRateTier(checkoutRate, 0.20, 0.40), hint: "Vermelho <20% · Amarelo 20–40% · Verde >40%" },
    { key: "buyerRate", label: "% Compradores", formatted: formatPercent(buyerRate), tier: binaryTier(buyerRate, 0.05), hint: "Mínimo 5% (visualização → compra)" },
    { key: "pageConversion", label: "Conv. da Página", formatted: formatPercent(pageConversion), tier: tieredRateTier(pageConversion, 0.08, 0.12), hint: "Vermelho <8% · Amarelo 8–12% · Verde >12% (checkout → compra)" },
  ];
}

export function isHealthyRow(metrics: HealthMetric[]) {
  return !metrics.some((metric) => metric.tier === "red");
}
