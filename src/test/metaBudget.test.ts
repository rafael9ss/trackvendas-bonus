import { describe, expect, it } from "vitest";
import { editableBudgetCurrency, parseBudgetAmount } from "../lib/metaBudget";
import { confirmedBudgetPatch } from "../../supabase/functions/_shared/meta-budget";

describe("budget in account currency", () => {
  it("updates only a confirmed native budget while retaining cached financial metrics", () => {
    const cached = { daily_budget: "1000", native_spend_cents: 567, fx_rate_to_brl: 5.2, effective_status: "ACTIVE" };
    expect({ ...cached, ...confirmedBudgetPatch({ daily_budget: "1550" }, 1550, "now") }).toEqual({ ...cached, daily_budget: "1550", budget_checked_at: "now" });
    for (const daily_budget of [undefined, "NaN", "1551", "-1"]) expect(() => confirmedBudgetPatch({ daily_budget }, 1550, "now")).toThrow(/confirmou/);
  });
  it("allows BRL and USD only when currency is known", () => {
    expect(editableBudgetCurrency("USD")).toBe(true);
    expect(editableBudgetCurrency("BRL")).toBe(true);
    expect(editableBudgetCurrency(undefined)).toBe(false);
    expect(editableBudgetCurrency("JPY")).toBe(false);
  });
  it("sends 10.50 dollars as 1050 cents without currency conversion", () => {
    expect(parseBudgetAmount("10.50")).toBe(1050);
    expect(parseBudgetAmount("10,50")).toBe(1050);
    expect(parseBudgetAmount("10")).toBe(1000);
    for (const input of ["1.000,00", "10.500", "0.50", "-10", "Infinity", ""]) expect(parseBudgetAmount(input)).toBeNaN();
  });
});
