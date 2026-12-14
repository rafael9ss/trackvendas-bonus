import type { Order } from "../types";
import { normalizeCountryCode } from "../../supabase/functions/_shared/country";

export interface CountrySales { code: string; name: string; count: number; share: number }
const names = new Intl.DisplayNames(["pt-BR"], { type: "region" });

export function summarizeSalesCountries(orders: readonly Order[]) {
  const counts = new Map<string, number>();
  const seen = new Set<string>();
  let total = 0;
  let unknown = 0;
  for (const order of orders) {
    if (order.status !== "approved" || seen.has(order.id)) continue;
    seen.add(order.id);
    total += 1;
    const code = normalizeCountryCode(order.countryCode);
    if (!code) { unknown += 1; continue; }
    counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  const countries: CountrySales[] = [...counts].map(([code, count]) => ({ code, name: names.of(code) ?? code, count, share: total ? count / total * 100 : 0 }))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
  return { countries, total, unknown };
}

// Area, rather than radius, grows with the number of sales. Bound the visual size
// so a dominant country remains readable without hiding its neighbours.
export function salesMarkerRadius(count: number, maxCount: number) {
  return 4 + 14 * Math.sqrt(Math.max(0, count) / Math.max(1, maxCount));
}
