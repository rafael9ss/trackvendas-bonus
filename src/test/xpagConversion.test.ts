import { describe, expect, it, vi } from "vitest";
import { XPAG_MXN_EXTRA_DEDUCTION_RATE, convertToBrlCents, fetchFiatRateToBrl } from "../../supabase/functions/_shared/foreign-exchange";
import { xpagIgnoreReason } from "../../supabase/functions/_shared/normalizers";

const answer = (body: unknown, ok = true, status = 200) => vi.fn(async () => ({ ok, status, json: async () => body }) as unknown as Response) as unknown as typeof fetch;

describe("cotação de pesos mexicanos para reais", () => {
  it("lê a cotação do dia e devolve a data que a fonte usou", async () => {
    const fetchMock = answer({ amount: 1, base: "MXN", date: "2026-10-29", rates: { BRL: 0.28545 } });
    await expect(fetchFiatRateToBrl("mxn", "2026-10-30", fetchMock)).resolves.toEqual({ rate: 0.28545, date: "2026-10-29", source: "FRANKFURTER_ECB_REFERENCE" });
    expect(String((fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0])).toBe("https://api.frankfurter.dev/v1/2026-10-30?base=MXN&symbols=BRL");
  });

  it("recusa moedas que não são suportadas, em vez de chutar um valor", async () => {
    const fetchMock = answer({});
    await expect(fetchFiatRateToBrl("COP", "2026-10-30", fetchMock)).rejects.toThrow(/não é suportada/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("falha quando a fonte responde erro ou algo estranho", async () => {
    await expect(fetchFiatRateToBrl("MXN", "2026-10-30", answer({}, false, 503))).rejects.toThrow(/indisponível/);
    await expect(fetchFiatRateToBrl("MXN", "2026-10-30", answer({ date: "2026-10-29", rates: {} }))).rejects.toThrow(/inválida/);
    await expect(fetchFiatRateToBrl("MXN", "2026-10-30", answer({ date: "2026-10-29", rates: { BRL: 5000 } }))).rejects.toThrow(/inválida/);
    await expect(fetchFiatRateToBrl("MXN", "30/10/2026", answer({}))).rejects.toThrow(/Data/);
  });

  it("converte em centavos e mantém bruto - taxa = líquido", () => {
    // 309 MXN com taxa de 14,27 MXN, cotação 0,28545
    expect(convertToBrlCents({ gross: 309, fee: 14.27 }, 0.28545)).toEqual({ grossCents: 8820, feeCents: 407, netCents: 8413 });
  });

  it("soma o desconto extra da XPag à taxa e mantém bruto - taxa = líquido", () => {
    // líquido do aviso MXN 294,73; 2% disso = MXN 5,89 = 168 centavos de real
    const converted = convertToBrlCents({ gross: 309, fee: 14.27, net: 294.73 }, 0.28545, XPAG_MXN_EXTRA_DEDUCTION_RATE);
    expect(converted).toEqual({ grossCents: 8820, feeCents: 575, netCents: 8245 });
    expect(converted.grossCents - converted.feeCents).toBe(converted.netCents);
  });

  it("não aplica desconto extra quando a taxa extra é zero", () => {
    expect(convertToBrlCents({ gross: 309, fee: 14.27, net: 294.73 }, 0.28545, 0).netCents).toBe(8413);
  });
});

describe("carrinho abandonado da XPag", () => {
  it("é ignorado em vez de virar falha", () => {
    expect(xpagIgnoreReason({ event: "checkout.abandoned", order: { status: "pending" } })).toBe("abandoned_checkout");
  });

  it("não afeta vendas pagas nem estornos", () => {
    expect(xpagIgnoreReason({ event: "checkout.paid", order: { status: "paid" } })).toBeUndefined();
    expect(xpagIgnoreReason({ event: "checkout.refunded", order: { status: "refunded" } })).toBeUndefined();
  });
});
