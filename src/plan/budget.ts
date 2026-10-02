/**
 * How planned kcal compare with a target. Green (OK) within ±10%, UNDER below
 * 90%, OVER above 110%, EMPTY when nothing is planned. Only shown, never
 * enforced. Shared by the week totals and the suggestions.
 */
export type BudgetStatus = "EMPTY" | "UNDER" | "OK" | "OVER";

export const BAND = 0.1;

export function budgetStatus(
  kcal: number,
  target: number,
  empty: boolean,
): BudgetStatus {
  if (empty) return "EMPTY";
  if (target === 0) return kcal === 0 ? "OK" : "OVER";
  // Whole-number comparison, so 90% and 110% are exactly in the band.
  if (kcal * 10 < target * 9) return "UNDER";
  if (kcal * 10 > target * 11) return "OVER";
  return "OK";
}
