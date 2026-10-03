import { Prisma } from "@prisma/client";
import { foldName } from "../ingredients/ingredient-names";
import { keyOrder, NONE } from "./merge";

/**
 * Display rules for shopping quantities. Stored amounts are exact; rounding
 * happens once, here: g/ml whole (from 1,000 as kg/l with up to 2 decimals),
 * count units rounded up, spoons and pinches up to 2 decimals.
 */
const COUNT_UNITS = new Set([
  "PIECE",
  "CLOVE",
  "SLICE",
  "BUNCH",
  "PACK",
  "CAN",
  "CUP",
]);

export interface DisplayQuantity {
  quantity: string | null;
  unit: string | null;
}

export function displayQuantity(
  dimensionKey: string | null,
  quantity: Prisma.Decimal | null,
): DisplayQuantity {
  if (quantity === null || dimensionKey === null || dimensionKey === NONE) {
    return { quantity: null, unit: null };
  }
  if (dimensionKey === "MASS" || dimensionKey === "VOLUME") {
    const [small, big] = dimensionKey === "MASS" ? ["G", "KG"] : ["ML", "L"];
    if (quantity.greaterThanOrEqualTo(1000)) {
      return { quantity: upTo2(quantity.div(1000)), unit: big };
    }
    // Whole grams, but never round a small amount down to nothing.
    return {
      quantity: quantity.lessThan(1)
        ? upTo2(quantity)
        : quantity.toDecimalPlaces(0).toString(),
      unit: small,
    };
  }
  if (COUNT_UNITS.has(dimensionKey)) {
    // Round to 2 places first, so 3 × ⅓ (0.999) is 1 and not 2.
    return {
      quantity: quantity
        .toDecimalPlaces(2)
        .toDecimalPlaces(0, Prisma.Decimal.ROUND_CEIL)
        .toString(),
      unit: dimensionKey,
    };
  }
  return { quantity: upTo2(quantity), unit: dimensionKey };
}

function upTo2(d: Prisma.Decimal): string {
  return d.toDecimalPlaces(2).toString();
}

export interface SortableLine {
  name: string;
  ticked: boolean;
  dimensionKey: string | null;
  createdAt: Date;
  id: string;
}

/** Unticked first; by name, so lines of one ingredient stay together; then unit order, age, id. */
export function compareLines(a: SortableLine, b: SortableLine): number {
  return (
    Number(a.ticked) - Number(b.ticked) ||
    foldName(a.name).localeCompare(foldName(b.name)) ||
    keyOrder(a.dimensionKey ?? NONE, b.dimensionKey ?? NONE) ||
    a.createdAt.getTime() - b.createdAt.getTime() ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}
