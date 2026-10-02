import { Prisma } from "@prisma/client";
import { UNIT_DIMENSION, type Unit } from "../units/units";

/**
 * How a contribution (an own item, or a scaled recipe line from the plan)
 * lands on the shopping list. Pure: the caller loads the list's lines, asks
 * `planMerge` and writes the result.
 *
 * A contribution normalises to a dimension key and an exact quantity: g/kg →
 * MASS in g, ml/l → VOLUME in ml, any other unit keeps its code, no amount →
 * NONE. It merges into the oldest **unticked** line of the same ingredient
 * and key; a ticked line is left alone, so a new line appears next to it.
 *
 * Amount-less contributions ("Salt") join an unticked line of the ingredient
 * if there is one (MASS, then VOLUME, then unit codes A–Z, then NONE); a line
 * without an amount takes the amount of the next contribution that has one.
 */
export const NONE = "NONE";

export type Decimal = Prisma.Decimal;

export interface Contribution {
  ingredientId: string;
  amount: Decimal | null;
  unit: Unit | null;
}

export interface LineState {
  id: string;
  ingredientId: string | null;
  dimensionKey: string | null;
  quantity: Decimal | null;
  ticked: boolean;
  createdAt: Date;
}

export type MergePlan =
  | {
      kind: "update";
      lineId: string;
      dimensionKey: string;
      quantity: Decimal | null;
    }
  | { kind: "create"; dimensionKey: string; quantity: Decimal | null };

/** The dimension key and exact base quantity of an amount + unit. */
export function normalise(
  amount: Decimal | null,
  unit: Unit | null,
): { dimensionKey: string; quantity: Decimal | null } {
  if (amount === null || unit === null)
    return { dimensionKey: NONE, quantity: null };
  const dim = UNIT_DIMENSION[unit];
  if (dim)
    return { dimensionKey: dim.dimension, quantity: amount.mul(dim.factor) };
  return { dimensionKey: unit, quantity: amount };
}

/** Order in which an amount-less contribution picks among existing lines. */
export function keyOrder(a: string, b: string): number {
  const rank = (k: string) =>
    k === "MASS" ? 0 : k === "VOLUME" ? 1 : k === NONE ? 3 : 2;
  return rank(a) - rank(b) || a.localeCompare(b);
}

export function planMerge(lines: LineState[], c: Contribution): MergePlan {
  const open = lines
    .filter(
      (l) => l.ingredientId === c.ingredientId && !l.ticked && l.dimensionKey,
    )
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const { dimensionKey, quantity } = normalise(c.amount, c.unit);

  if (quantity === null) {
    const target = [...open].sort((a, b) =>
      keyOrder(a.dimensionKey!, b.dimensionKey!),
    )[0];
    return target
      ? {
          kind: "update",
          lineId: target.id,
          dimensionKey: target.dimensionKey!,
          quantity: target.quantity,
        }
      : { kind: "create", dimensionKey: NONE, quantity: null };
  }

  const same = open.find((l) => l.dimensionKey === dimensionKey);
  if (same) {
    return {
      kind: "update",
      lineId: same.id,
      dimensionKey,
      quantity: same.quantity === null ? quantity : same.quantity.add(quantity),
    };
  }
  // A line without an amount takes the first amount that comes along.
  const bare = open.find((l) => l.dimensionKey === NONE);
  if (bare) return { kind: "update", lineId: bare.id, dimensionKey, quantity };
  return { kind: "create", dimensionKey, quantity };
}

/** Applies a plan to an in-memory list, so several contributions can be planned in a row. */
export function applyPlan(
  lines: LineState[],
  c: Contribution,
  plan: MergePlan,
  newId: string,
  now: Date,
): LineState[] {
  if (plan.kind === "update") {
    return lines.map((l) =>
      l.id === plan.lineId
        ? { ...l, dimensionKey: plan.dimensionKey, quantity: plan.quantity }
        : l,
    );
  }
  return [
    ...lines,
    {
      id: newId,
      ingredientId: c.ingredientId,
      dimensionKey: plan.dimensionKey,
      quantity: plan.quantity,
      ticked: false,
      createdAt: now,
    },
  ];
}
