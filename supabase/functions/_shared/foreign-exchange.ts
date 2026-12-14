type RatePoint = { rate: number; date: string };

export type BcbRates = Map<string, number> & { source?: string };

export function requireSupportedMetaCurrency(value: unknown): string {
  const currency = String(value ?? "").trim().toUpperCase();
  if (!currency) throw new Error("A Meta não informou a moeda da conta; sincronização financeira interrompida para evitar valores incorretos");
  if (currency !== "USD" && currency !== "BRL") throw new Error(`A conta Meta está em ${currency}; conversão para BRL ainda não é suportada`);
  return currency;
}

export async function fetchUsdBrlRates(start: string, end: string, cached: BcbRates = new Map()): Promise<BcbRates> {
  const from = addDays(start, -7);
  const url = `https://api.bcb.gov.br/dados/serie/bcdata.sgs.1/dados?formato=json&dataInicial=${bcbDate(from)}&dataFinal=${bcbDate(end)}`;
  const olindaDate = (date: string) => `${date.slice(5, 7)}-${date.slice(8, 10)}-${date.slice(0, 4)}`;
  const fallback = new URL("https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoDolarPeriodo(dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)");
  fallback.searchParams.set("@dataInicial", `'${olindaDate(from)}'`);
  fallback.searchParams.set("@dataFinalCotacao", `'${olindaDate(end)}'`);
  fallback.searchParams.set("$format", "json");
  fallback.searchParams.set("$select", "cotacaoVenda,dataHoraCotacao");
  fallback.searchParams.set("$orderby", "dataHoraCotacao asc");
  // BCB's OData parser requires %20 for spaces in $orderby (not form-style '+').
  for (const [index, endpoint] of [url, fallback.toString().replace(/\+/g, "%20")].entries()) {
    try {
      const response = await fetch(endpoint, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(8000) });
      if (!response.ok) continue;
      const body = await response.json();
      const points = index === 0 ? body : body?.value;
      if (!Array.isArray(points)) continue;
      const rates: BcbRates = new Map();
      rates.source = index === 0 ? "BCB_SGS_1_USD_SELL" : "BCB_PTAX_ODATA_USD_SELL";
      for (const point of points) {
        const date = index === 0 && typeof point?.data === "string" ? point.data.split("/").reverse().join("-") : String(point?.dataHoraCotacao ?? "").slice(0, 10);
        const rate = Number(String(index === 0 ? point?.valor : point?.cotacaoVenda).replace(",", "."));
        if (/^\d{4}-\d{2}-\d{2}$/.test(date) && date >= from && date <= end && Number.isFinite(rate) && rate > 0) rates.set(date, rate);
      }
      if (coversPeriod(rates, start, end)) return rates;
    } catch { /* Try the other official BCB endpoint, then previously verified rates. */ }
  }
  const rates: BcbRates = new Map([...cached].filter(([date, rate]) => date >= from && date <= end && Number.isFinite(rate) && rate > 0));
  rates.source = "BCB_VERIFIED_CACHE_USD_SELL";
  if (coversPeriod(rates, start, end)) return rates;
  throw new Error("Cotação USD/BRL indisponível nas duas fontes do BCB e sem cotação recente salva. Os dados anteriores foram preservados; tente sincronizar novamente mais tarde.");
}

function coversPeriod(rates: BcbRates, start: string, end: string) {
  if (!rates.size || start > end) return false;
  try {
    for (let day = start; day <= end; day = addDays(day, 1)) rateToBrl("USD", day, rates);
    return true;
  } catch { return false; }
}

export function cachedBcbRates(rows: Array<{ raw_metrics?: unknown }>): BcbRates {
  const rates: BcbRates = new Map();
  const conflicts = new Set<string>();
  for (const row of rows) {
    const raw = (row.raw_metrics ?? {}) as Record<string, unknown>;
    if (raw.native_currency !== "USD" || !["BCB_SGS_1_USD_SELL", "BCB_PTAX_ODATA_USD_SELL", "BCB_VERIFIED_CACHE_USD_SELL"].includes(String(raw.fx_source))) continue;
    const date = String(raw.fx_rate_date ?? "");
    const rate = Number(raw.fx_rate_to_brl);
    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(rate) && rate > 0) {
      if (rates.has(date) && rates.get(date) !== rate) conflicts.add(date);
      rates.set(date, rate);
    }
  }
  for (const date of conflicts) rates.delete(date);
  return rates;
}

export function rateToBrl(currency: string, date: string, rates: BcbRates): RatePoint {
  const normalized = currency.toUpperCase();
  if (normalized === "BRL") return { rate: 1, date };
  if (normalized !== "USD") throw new Error(`Conversão de moeda ${normalized} ainda não está disponível; gasto não foi gravado para evitar valores incorretos`);
  let cursor = date;
  for (let days = 0; days <= 7; days += 1) {
    const rate = rates.get(cursor);
    if (rate) return { rate, date: cursor };
    cursor = addDays(cursor, -1);
  }
  throw new Error(`BCB PTAX USD/BRL sem cotação disponível para ${date}`);
}

function addDays(date: string, amount: number) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}

function bcbDate(date: string) {
  const [year, month, day] = date.split("-");
  return `${day}/${month}/${year}`;
}

// Currencies with no Banco Central series are converted with the daily reference rate published by
// Frankfurter (European Central Bank). Only currencies listed here are converted; any other one is left
// unconverted instead of guessing a value.
const FRANKFURTER_CURRENCIES = new Set(["MXN"]);

export interface FiatRate { rate: number; date: string; source: string }

export async function fetchFiatRateToBrl(currency: string, date: string, fetchImpl: typeof fetch = fetch): Promise<FiatRate> {
  const code = currency.trim().toUpperCase();
  if (!FRANKFURTER_CURRENCIES.has(code)) throw new Error(`Conversão de ${code} para BRL não é suportada`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Data da cotação inválida");
  const response = await fetchImpl(`https://api.frankfurter.dev/v1/${date}?base=${code}&symbols=BRL`, {
    headers: { accept: "application/json" }, signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) throw new Error(`Cotação ${code}/BRL indisponível (HTTP ${response.status})`);
  const body = await response.json();
  const rate = Number(body?.rates?.BRL);
  const rateDate = String(body?.date ?? "");
  // Guard against a malformed answer corrupting financial figures.
  if (!Number.isFinite(rate) || rate < 0.001 || rate > 100 || !/^\d{4}-\d{2}-\d{2}$/.test(rateDate)) throw new Error(`Cotação ${code}/BRL inválida`);
  return { rate, date: rateDate, source: "FRANKFURTER_ECB_REFERENCE" };
}

// Observed on XPag MXN sales: the balance credited to the wallet is about 2% below the "net" in the webhook
// (MXN 294.73 reported, MXN 288.85 credited, on two sales of the same price). The cause is not documented
// by XPag, so the difference is counted as an extra fee on the converted sale. Adjust here if XPag explains it.
export const XPAG_MXN_EXTRA_DEDUCTION_RATE = 0.02;

export function convertToBrlCents(amounts: { gross: number; fee: number; net?: number }, rate: number, extraDeductionRate = 0) {
  const grossCents = Math.round(amounts.gross * rate * 100);
  const reportedFeeCents = Math.round(amounts.fee * rate * 100);
  const net = amounts.net ?? amounts.gross - amounts.fee;
  const extraCents = Math.round(net * rate * 100 * extraDeductionRate);
  // The extra deduction goes into the fee so that gross - fee = net keeps holding.
  const feeCents = reportedFeeCents + extraCents;
  return { grossCents, feeCents, netCents: grossCents - feeCents };
}
