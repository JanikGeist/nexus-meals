// Response shapes, for the OpenAPI document (the Swagger CLI plugin reads *.dto.ts).
import type { BudgetStatus } from "../budget";

export class WeekSlotView {
  /** null while the week is not materialized (the slot is a template). */
  id!: string | null;
  name!: string;
  kcalTarget!: number;
  position!: number;
}

export class PlanEntryView {
  id!: string;
  weekSlotId!: string;
  /** 1 = Monday … 7 = Sunday. */
  day!: number;
  position!: number;
  kind!: "RECIPE" | "ONE_OFF";
  recipeId!: string | null;
  /** The recipe's title, or the one-off's name. */
  title!: string;
  kcalPerPortion!: number | null;
  portions!: number | null;
  /** kcal per portion × portions (live recipe value), or the one-off's kcal. */
  kcal!: number;
}

export class BudgetCell {
  kcal!: number;
  target!: number;
  status!: BudgetStatus;
}

export class WeekBudget extends BudgetCell {
  /** Rounded week kcal / 7. */
  avgPerDay!: number;
}

export class WeekTotals {
  /** [slot index][day index 0–6]. */
  slots!: BudgetCell[][];
  /** Day index 0 = Monday. */
  days!: BudgetCell[];
  week!: WeekBudget;
}

export class WeekView {
  /** false: nobody edited this week yet; slots come from the templates. */
  materialized!: boolean;
  isoYear!: number;
  isoWeek!: number;
  /** The Monday, "YYYY-MM-DD". */
  weekStart!: string;
  /** The first day of the week (Monday), "YYYY-MM-DD"; same as weekStart. */
  from!: string;
  /** The last day of the week (Sunday), "YYYY-MM-DD". */
  to!: string;
  /** Monday to Sunday, "YYYY-MM-DD". */
  days!: string[];
  slots!: WeekSlotView[];
  entries!: PlanEntryView[];
  totals!: WeekTotals;
}

export class ClearResult {
  removed!: number;
}

export class PlanUsage {
  /** Plan entries that would become one-off items if the recipe is deleted. */
  entries!: number;
}
