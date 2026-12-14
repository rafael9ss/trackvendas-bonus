export const editableBudgetCurrency = (currency?: string) => ["BRL", "USD"].includes(currency?.toUpperCase() ?? "");

export function parseBudgetAmount(value: string): number {
  const text = value.trim();
  // Accept either decimal separator; reject grouping and ambiguous input.
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(text)) return NaN;
  const cents = Math.round(Number(text.replace(",", ".")) * 100);
  return Number.isSafeInteger(cents) && cents >= 100 ? cents : NaN;
}
