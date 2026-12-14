import { describe, expect, it } from "vitest";
import { demoOrders } from "../data/demo";
import { salesMarkerRadius, summarizeSalesCountries } from "../lib/salesCountries";
import { countryCodes, extractBuyerCountry } from "../../supabase/functions/_shared/country";
import world from "../data/worldMap.json";
import type { Order } from "../types";

const order = (id: string, countryCode?: string, status: Order["status"] = "approved"): Order => ({ ...demoOrders[0], id, countryCode, status });

describe("sales by country", () => {
  it("counts only approved sales, deduplicates orders, and keeps unknown countries separate", () => {
    const result = summarizeSalesCountries([order("1", "BR"), order("2", "Brasil"), order("3", "USA"), order("4"), order("5", "ZZ"), order("6", "US", "refunded"), order("7", "BR", "pending"), order("1", "BR")]);
    expect(result.total).toBe(5);
    expect(result.unknown).toBe(2);
    expect(result.countries.map(country => [country.code, country.count, country.share])).toEqual([["BR", 2, 40], ["US", 1, 20]]);
    expect(result.countries[0].name).toBe("Brasil");
  });
  it("uses the supplied filtered collection and handles no sales", () => {
    expect(summarizeSalesCountries([order("3", "US")]).countries.map(country => country.code)).toEqual(["US"]);
    expect(summarizeSalesCountries([])).toEqual({ total: 0, unknown: 0, countries: [] });
  });
  it("grows marker size monotonically without unbounded dominant bubbles", () => {
    expect(salesMarkerRadius(1, 100)).toBeLessThan(salesMarkerRadius(25, 100));
    expect(salesMarkerRadius(25, 100)).toBeLessThan(salesMarkerRadius(100, 100));
    expect(salesMarkerRadius(1000000, 1000000)).toBe(18);
  });
  it("has finite map positions for all supported country codes", () => {
    const locations = world.locations as Record<string, number[]>;
    for (const code of countryCodes) {
      expect(locations[code], code).toBeDefined();
      expect(locations[code].every(Number.isFinite), code).toBe(true);
      expect(locations[code][0], code).toBeGreaterThanOrEqual(0);
      expect(locations[code][0], code).toBeLessThanOrEqual(world.width);
      expect(locations[code][1], code).toBeGreaterThanOrEqual(0);
      expect(locations[code][1], code).toBeLessThanOrEqual(world.height);
    }
  });
  it("uses explicit Hotmart buyer/checkout country and never producer location or USD", () => {
    expect(extractBuyerCountry({ data: { buyer: { address: { country_iso: "MEX" } }, purchase: { checkout_country: { iso: "US" } } } })).toBe("MX");
    expect(extractBuyerCountry({ data: { purchase: { checkout_country: { name: "Estados Unidos" } } } })).toBe("US");
    expect(extractBuyerCountry({ data: { producer: { country: "BR" }, purchase: { price: { currency_value: "USD" } } } })).toBeUndefined();
  });
});
