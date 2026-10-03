/**
 * Ranks the user's recipes by how well a whole number of portions fits what
 * a meal can still take. Pure, so the rules are tested without a database.
 *
 * The meal's aim is what the day has left, minus the targets of the day's
 * other meals that are still empty (kept free for them):
 *   target = max(0, dayTarget − dayPlanned − reserved)
 * so an over-full earlier meal shrinks later suggestions and the last open
 * meal gets the whole rest.
 *
 * Portions are 1–3: the count closest to the target that overshoots it by at
 * most 10% (ties → fewer portions); if one portion already exceeds 110%, 1.
 * A result within 90–110% of the target is "in band" and ranks first.
 */

export const MAX_SUGGESTED_PORTIONS = 3;
export const SUGGESTION_LIMIT = 10;

export interface SuggestionSlot {
  kcalTarget: number;
  /** Whether anything is planned in this meal on the day. */
  hasEntries: boolean;
}

export interface SuggestionRecipe {
  id: string;
  title: string;
  kcalPerPortion: number;
}

export interface SuggestionInput {
  /** The day's meals, in order. */
  slots: SuggestionSlot[];
  /** Index of the meal being added to. */
  slotIndex: number;
  /** kcal already planned on the day, all meals. */
  dayPlannedKcal: number;
  recipes: SuggestionRecipe[];
  /** Entries per recipe id in the whole week. */
  plannedThisWeek: Map<string, number>;
  limit?: number;
}

export interface Suggestion {
  recipeId: string;
  title: string;
  kcalPerPortion: number;
  portions: number;
  kcal: number;
  /** |target − kcal| */
  deviation: number;
  /** kcal within 90–110% of the target. */
  inBand: boolean;
  plannedThisWeek: number;
}

export interface SuggestionResult {
  targetKcal: number;
  /** Day target minus everything planned that day (may be negative). */
  dayRemainingKcal: number;
  /** Targets of the day's other, still empty meals. */
  reservedKcal: number;
  items: Suggestion[];
}

export function rankSuggestions(input: SuggestionInput): SuggestionResult {
  const dayTarget = input.slots.reduce((s, x) => s + x.kcalTarget, 0);
  const reserved = input.slots.reduce(
    (s, x, i) =>
      i !== input.slotIndex && !x.hasEntries ? s + x.kcalTarget : s,
    0,
  );
  const dayRemaining = dayTarget - input.dayPlannedKcal;
  const target = Math.max(0, dayRemaining - reserved);

  const items = input.recipes
    .filter((r) => r.kcalPerPortion > 0)
    .map((r): Suggestion => {
      const portions = choosePortions(r.kcalPerPortion, target);
      const kcal = portions * r.kcalPerPortion;
      return {
        recipeId: r.id,
        title: r.title,
        kcalPerPortion: r.kcalPerPortion,
        portions,
        kcal,
        deviation: Math.abs(target - kcal),
        inBand: inBand(kcal, target),
        plannedThisWeek: input.plannedThisWeek.get(r.id) ?? 0,
      };
    })
    .sort(
      (a, b) =>
        Number(b.inBand) - Number(a.inBand) ||
        a.deviation - b.deviation ||
        a.title.localeCompare(b.title),
    )
    .slice(0, input.limit ?? SUGGESTION_LIMIT);

  return {
    targetKcal: target,
    dayRemainingKcal: dayRemaining,
    reservedKcal: reserved,
    items,
  };
}

/** Whole-number comparisons, so 90% and 110% are inside. */
const atMost110 = (kcal: number, target: number) => kcal * 10 <= target * 11;

export function choosePortions(kcalPerPortion: number, target: number): number {
  let best = 1;
  let bestDeviation = Infinity;
  for (let n = 1; n <= MAX_SUGGESTED_PORTIONS; n++) {
    const kcal = n * kcalPerPortion;
    if (!atMost110(kcal, target)) break;
    const deviation = Math.abs(target - kcal);
    if (deviation < bestDeviation) {
      best = n;
      bestDeviation = deviation;
    }
  }
  return best;
}

export function inBand(kcal: number, target: number): boolean {
  return target > 0 && kcal * 10 >= target * 9 && atMost110(kcal, target);
}
