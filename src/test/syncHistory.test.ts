import { describe, expect, it } from "vitest";
import { buildSyncHistory, formatSince } from "../lib/syncHistory";
import type { MetaMetricSnapshot } from "../types";

function snap(over: Partial<MetaMetricSnapshot>): MetaMetricSnapshot {
  return {
    id: crypto.randomUUID(), projectId: "p1", level: "campaign", externalId: "c1", name: "Campanha 1",
    periodStart: "2026-09-10", periodEnd: "2026-09-10", capturedAt: "2026-09-10T12:00:00Z",
    spendCents: 0, revenueCents: 0, netRevenueCents: 0, sales: 0, roas: null, roi: null, ...over,
  };
}

describe("buildSyncHistory", () => {
  it("sem dois retratos do mesmo período, não há histórico", () => {
    const only = [snap({ capturedAt: "2026-09-10T12:00:00Z", roi: 3 })];
    expect(buildSyncHistory(only, "2026-09-10", "2026-09-10").hasHistory).toBe(false);
  });

  it("compara os dois retratos mais recentes e marca queda de ROI", () => {
    const snapshots = [
      snap({ capturedAt: "2026-09-10T12:00:00Z", externalId: "c1", roi: 3, roas: 3.2, revenueCents: 380_00, spendCents: 120_00, sales: 4 }),
      snap({ capturedAt: "2026-09-10T14:10:00Z", externalId: "c1", roi: 2.1, roas: 2.4, revenueCents: 610_00, spendCents: 250_00, sales: 6 }),
    ];
    const history = buildSyncHistory(snapshots, "2026-09-10", "2026-09-10");
    expect(history.hasHistory).toBe(true);
    expect(history.currentCapturedAt).toBe("2026-09-10T14:10:00Z");
    expect(history.roiDown).toBe(1);
    expect(history.roiUp).toBe(0);
    const [delta] = history.deltas;
    expect(delta.roiChange).toBeCloseTo(-0.9, 5);
    expect(delta.revenueChange).toBe(230_00); // faturamento SUBIU mesmo com ROI caindo
    expect(delta.spendChange).toBe(130_00);
    expect(delta.salesChange).toBe(2);
  });

  it("ordena as maiores quedas de ROI primeiro e ignora o que não mudou", () => {
    const base = { periodStart: "2026-09-10", periodEnd: "2026-09-10" };
    const older = "2026-09-10T10:00:00Z";
    const newer = "2026-09-10T13:00:00Z";
    const snapshots = [
      snap({ ...base, capturedAt: older, externalId: "a", roi: 2, spendCents: 100, revenueCents: 200 }),
      snap({ ...base, capturedAt: newer, externalId: "a", roi: 1.2, spendCents: 100, revenueCents: 120 }),
      snap({ ...base, capturedAt: older, externalId: "b", roi: 2, spendCents: 100, revenueCents: 200 }),
      snap({ ...base, capturedAt: newer, externalId: "b", roi: 1.9, spendCents: 100, revenueCents: 190 }),
      snap({ ...base, capturedAt: older, externalId: "c", roi: 2, spendCents: 100, revenueCents: 200 }),
      snap({ ...base, capturedAt: newer, externalId: "c", roi: 2, spendCents: 100, revenueCents: 200 }),
    ];
    const history = buildSyncHistory(snapshots, "2026-09-10", "2026-09-10");
    expect(history.deltas.map((d) => d.externalId)).toEqual(["a", "b"]);
    expect(history.roiDown).toBe(2);
  });

  it("períodos diferentes não se misturam", () => {
    const snapshots = [
      snap({ capturedAt: "2026-09-10T12:00:00Z", periodStart: "2026-09-10", periodEnd: "2026-09-10", roi: 3 }),
      snap({ capturedAt: "2026-09-09T12:00:00Z", periodStart: "2026-09-01", periodEnd: "2026-09-07", roi: 1 }),
    ];
    expect(buildSyncHistory(snapshots, "2026-09-10", "2026-09-10").hasHistory).toBe(false);
  });
});

describe("formatSince", () => {
  const now = new Date("2026-09-10T15:00:00Z").getTime();
  it("minutos e horas", () => {
    expect(formatSince("2026-09-10T14:30:00Z", now)).toBe("há 30 min");
    expect(formatSince("2026-09-10T12:50:00Z", now)).toBe("há 2h10");
    expect(formatSince("2026-09-10T13:00:00Z", now)).toBe("há 2h");
  });
  it("nulo vira travessão", () => {
    expect(formatSince(null, now)).toBe("—");
  });
});
