/**
 * How planned kcal compare with a target: OK (green) up to the target, WARN
 * (yellow) up to 10% over it, OVER (red) beyond, EMPTY when nothing is
 * planned. Being under the target is fine. Only shown, never enforced.
 */
export type BudgetStatus = "EMPTY" | "OK" | "WARN" | "OVER";

export function budgetStatus(
  kcal: number,
  target: number,
  empty: boolean,
): BudgetStatus {
  if (empty) return "EMPTY";
  if (kcal <= target) return "OK";
  // Whole-number comparison, so exactly 110% is still WARN.
  if (kcal * 10 <= target * 11) return "WARN";
  return "OVER";
}
