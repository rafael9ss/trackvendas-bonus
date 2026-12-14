import { describe, expect, it } from "vitest";
import { getDateRange, isInDateRange, makeCustomDateRange } from "../lib/dateRange";

describe("filtro de período", () => {
  const now = new Date("2026-08-30T12:00:00-03:00");

  it("gera hoje, ontem e últimos 7 dias com limites inclusivos", () => {
    expect(getDateRange("today", now)).toMatchObject({ start: "2026-08-30", end: "2026-08-30" });
    expect(getDateRange("yesterday", now)).toMatchObject({ start: "2026-08-29", end: "2026-08-29" });
    expect(getDateRange("7d", now)).toMatchObject({ start: "2026-08-24", end: "2026-08-30" });
  });

  it("aceita intervalo personalizado e normaliza a ordem", () => {
    expect(makeCustomDateRange("2026-08-30", "2026-08-27")).toMatchObject({ start: "2026-08-27", end: "2026-08-30" });
  });

  it("compara datas e timestamps no fuso da operação", () => {
    const range = getDateRange("today", now);
    expect(isInDateRange("2026-08-30", range)).toBe(true);
    expect(isInDateRange("2026-08-29T23:59:00-03:00", range)).toBe(false);
  });

  it("não usa a data UTC ao filtrar um timestamp em São Paulo", () => {
    const range = getDateRange("today", new Date("2026-08-30T12:00:00-03:00"));
    expect(isInDateRange("2026-08-30T01:02:47Z", range)).toBe(false);
    expect(isInDateRange("2026-08-30T03:20:34Z", range)).toBe(true);
  });
});
