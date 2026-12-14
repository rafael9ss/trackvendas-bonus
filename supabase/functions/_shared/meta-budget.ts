export function confirmedBudgetPatch(confirmed: Record<string, unknown>, requested: unknown, checkedAt: string) {
  const cents = Number(confirmed.daily_budget);
  if (!Number.isSafeInteger(cents) || cents < 100 || cents !== Number(requested)) throw new Error("A Meta recebeu o pedido, mas ainda não confirmou o orçamento solicitado. Confira no Gerenciador antes de repetir.");
  return { daily_budget: String(cents), budget_checked_at: checkedAt };
}
