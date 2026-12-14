import { afterEach, describe, expect, it, vi } from "vitest";
import { cachedBcbRates, fetchUsdBrlRates, rateToBrl, requireSupportedMetaCurrency } from "../../supabase/functions/_shared/foreign-exchange";
afterEach(() => vi.unstubAllGlobals());

describe("câmbio de gasto Meta", () => {
  it("falls back from HTML with HTTP 200 to official PTAX and uses Friday on Sunday", async () => {
    const request = vi.fn().mockResolvedValueOnce(new Response("<html>unavailable</html>")).mockResolvedValueOnce(new Response(JSON.stringify({ value: [{ cotacaoVenda: 5.0826, dataHoraCotacao: "2026-10-16 13:00:00" }] })));
    vi.stubGlobal("fetch", request);
    const rates = await fetchUsdBrlRates("2026-10-18", "2026-10-18");
    expect(rateToBrl("USD", "2026-10-18", rates)).toEqual({ rate: 5.0826, date: "2026-10-16" });
    expect(rates.source).toBe("BCB_PTAX_ODATA_USD_SELL");
    expect(String(request.mock.calls[1][0])).toContain("olinda.bcb.gov.br");
    expect(String(request.mock.calls[1][0])).not.toContain("+");
    expect(String(request.mock.calls[1][0])).toContain("dataHoraCotacao%20asc");
  });
  it("tries the alternate source when the first source cannot cover the requested period", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response('[{"data":"16/10/2026","valor":"5.08"}]')).mockResolvedValueOnce(new Response(JSON.stringify({ value: [{ cotacaoVenda: 5, dataHoraCotacao: "2026-10-09 13:00:00" }, { cotacaoVenda: 5.08, dataHoraCotacao: "2026-10-16 13:00:00" }] }))));
    const rates = await fetchUsdBrlRates("2026-10-09", "2026-10-18");
    expect(rates.source).toBe("BCB_PTAX_ODATA_USD_SELL");
    expect(rateToBrl("USD", "2026-10-09", rates).rate).toBe(5);
  });
  it("uses verified cached rates after timeout and invalid payload, never future or stale rates", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new Error("timeout")).mockResolvedValue(new Response('{"value":[]}')));
    const rates = await fetchUsdBrlRates("2026-10-18", "2026-10-18", new Map([["2026-10-16", 5.08], ["2026-10-19", 6], ["2026-10-01", 7]]));
    expect([...rates]).toEqual([["2026-10-16", 5.08]]);
    expect(() => rateToBrl("USD", "2026-10-15", rates)).toThrow(/sem cotação/);
  });
  it("rejects missing rates and conflicting or untrusted saved conversion metadata", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => new Response('{"value":[{"cotacaoVenda":-1,"dataHoraCotacao":"2026-10-16"}]}')));
    await expect(fetchUsdBrlRates("2026-10-18", "2026-10-18")).rejects.toThrow(/indisponível/);
    const row = (rate: number, source = "BCB_SGS_1_USD_SELL") => ({ raw_metrics: { native_currency: "USD", fx_rate_date: "2026-10-16", fx_rate_to_brl: rate, fx_source: source } });
    expect(cachedBcbRates([row(5), row(6), row(7, "guessed")]).size).toBe(0);
  });
  it("exige a moeda real da conta e só permite BRL/USD", () => {
    expect(requireSupportedMetaCurrency("usd")).toBe("USD");
    expect(requireSupportedMetaCurrency("BRL")).toBe("BRL");
    expect(() => requireSupportedMetaCurrency(undefined)).toThrow(/não informou a moeda/);
    expect(() => requireSupportedMetaCurrency("EUR")).toThrow(/EUR/);
  });

  it("usa a última PTAX publicada até a data do gasto", () => {
    const rate = rateToBrl("USD", "2026-10-04", new Map([["2026-10-02", 5.2238]]));
    expect(rate).toEqual({ rate: 5.2238, date: "2026-10-02" });
    expect(Math.round(1581 * rate.rate)).toBe(8259);
  });

  it("recusa moedas sem taxa de câmbio implementada", () => {
    expect(() => rateToBrl("COP", "2026-10-04", new Map())).toThrow(/COP/);
  });
});
