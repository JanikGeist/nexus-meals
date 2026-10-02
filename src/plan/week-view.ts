import { budgetStatus, type BudgetStatus } from "./budget";
import type {
  BudgetCell,
  PlanEntryView,
  WeekSlotView,
  WeekTotals,
} from "./dto/week-response.dto";

/** An entry row as read from the database, with its recipe's live values. */
export interface EntryRow {
  id: string;
  weekSlotId: string;
  day: number;
  position: number;
  recipeId: string | null;
  portions: number | null;
  oneOffName: string | null;
  oneOffKcal: number | null;
  recipe: { title: string; kcalPerPortion: number } | null;
}

export function toEntryView(row: EntryRow): PlanEntryView {
  const base = {
    id: row.id,
    weekSlotId: row.weekSlotId,
    day: row.day,
    position: row.position,
  };
  if (row.recipeId && row.recipe) {
    const portions = row.portions ?? 1;
    return {
      ...base,
      kind: "RECIPE",
      recipeId: row.recipeId,
      title: row.recipe.title,
      kcalPerPortion: row.recipe.kcalPerPortion,
      portions,
      kcal: row.recipe.kcalPerPortion * portions,
    };
  }
  return {
    ...base,
    kind: "ONE_OFF",
    recipeId: null,
    title: row.oneOffName ?? "",
    kcalPerPortion: null,
    portions: null,
    kcal: row.oneOffKcal ?? 0,
  };
}

/** Totals per slot and day, per day, and for the week, with budget statuses. */
export function weekTotals(
  slots: WeekSlotView[],
  entries: PlanEntryView[],
): WeekTotals {
  const cell = (kcal: number, target: number, count: number): BudgetCell => ({
    kcal,
    target,
    status: budgetStatus(kcal, target, count === 0),
  });
  const sum = (list: PlanEntryView[]) => list.reduce((s, e) => s + e.kcal, 0);
  const dayTarget = slots.reduce((s, slot) => s + slot.kcalTarget, 0);
  const days = [1, 2, 3, 4, 5, 6, 7];

  const slotCells = slots.map((slot) =>
    days.map((day) => {
      const here = entries.filter(
        (e) => e.weekSlotId === slot.id && e.day === day,
      );
      return cell(sum(here), slot.kcalTarget, here.length);
    }),
  );
  const dayCells = days.map((day) => {
    const here = entries.filter((e) => e.day === day);
    return cell(sum(here), dayTarget, here.length);
  });
  const weekKcal = sum(entries);
  const week = cell(weekKcal, dayTarget * 7, entries.length);
  return {
    slots: slotCells,
    days: dayCells,
    week: { ...week, avgPerDay: Math.round(weekKcal / 7) },
  };
}

export type { BudgetStatus };
