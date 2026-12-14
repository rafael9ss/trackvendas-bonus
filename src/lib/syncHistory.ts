import type { MetaMetricSnapshot } from "../types";

export interface CampaignDelta {
  externalId: string;
  name: string;
  current: MetaMetricSnapshot;
  previous: MetaMetricSnapshot;
  roiChange: number | null;
  roasChange: number | null;
  revenueChange: number;
  spendChange: number;
  salesChange: number;
}

export interface SyncHistory {
  hasHistory: boolean;
  deltas: CampaignDelta[];
  currentCapturedAt: string | null;
  previousCapturedAt: string | null;
  roiDown: number;
  roiUp: number;
}

const ROI_EPSILON = 0.005;

/**
 * Compara os dois retratos mais recentes de um período (mesmo period_start/end).
 * Cada retrato é gravado a cada clique em "Sincronizar". Ordena pelas maiores
 * quedas de ROI primeiro — é o que o operador quer ver no topo.
 */
export function buildSyncHistory(snapshots: MetaMetricSnapshot[], periodStart: string, periodEnd: string): SyncHistory {
  const scoped = snapshots.filter((item) => item.periodStart === periodStart && item.periodEnd === periodEnd);
  const captures = [...new Set(scoped.map((item) => item.capturedAt))].sort((a, b) => b.localeCompare(a));
  const currentCapturedAt = captures[0] ?? null;
  const previousCapturedAt = captures[1] ?? null;
  if (!currentCapturedAt || !previousCapturedAt) {
    return { hasHistory: false, deltas: [], currentCapturedAt, previousCapturedAt, roiDown: 0, roiUp: 0 };
  }

  const mapFor = (capture: string) => new Map(scoped.filter((item) => item.capturedAt === capture).map((item) => [item.externalId, item]));
  const currentMap = mapFor(currentCapturedAt);
  const previousMap = mapFor(previousCapturedAt);

  const deltas: CampaignDelta[] = [];
  for (const [externalId, current] of currentMap) {
    const previous = previousMap.get(externalId);
    if (!previous) continue;
    const roiChange = current.roi !== null && previous.roi !== null ? current.roi - previous.roi : null;
    const roasChange = current.roas !== null && previous.roas !== null ? current.roas - previous.roas : null;
    const revenueChange = current.revenueCents - previous.revenueCents;
    const spendChange = current.spendCents - previous.spendCents;
    const salesChange = current.sales - previous.sales;
    const roiMoved = roiChange !== null && Math.abs(roiChange) >= ROI_EPSILON;
    if (!roiMoved && revenueChange === 0 && spendChange === 0 && salesChange === 0) continue;
    deltas.push({ externalId, name: current.name || previous.name || externalId, current, previous, roiChange, roasChange, revenueChange, spendChange, salesChange });
  }
  deltas.sort((a, b) => (a.roiChange ?? 0) - (b.roiChange ?? 0));

  return {
    hasHistory: true,
    deltas,
    currentCapturedAt,
    previousCapturedAt,
    roiDown: deltas.filter((item) => (item.roiChange ?? 0) <= -ROI_EPSILON).length,
    roiUp: deltas.filter((item) => (item.roiChange ?? 0) >= ROI_EPSILON).length,
  };
}

export function formatSince(value: string | null, now = Date.now()): string {
  if (!value) return "—";
  const diffMs = now - new Date(value).getTime();
  if (diffMs < 0) return "agora";
  const minutes = Math.round(diffMs / 60000);
  if (minutes < 1) return "agora mesmo";
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours < 24) return rest ? `há ${hours}h${String(rest).padStart(2, "0")}` : `há ${hours}h`;
  const days = Math.round(hours / 24);
  return `há ${days} ${days === 1 ? "dia" : "dias"}`;
}
