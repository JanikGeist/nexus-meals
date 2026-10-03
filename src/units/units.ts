import { IsIn, type ValidationOptions } from "class-validator";

/**
 * The fixed, language-neutral unit codes. Labels live in the frontend; the
 * API only ever sees these codes.
 */
export const UNIT_CODES = [
  "G",
  "KG",
  "ML",
  "L",
  "TSP",
  "TBSP",
  "PINCH",
  "PIECE",
  "CLOVE",
  "SLICE",
  "BUNCH",
  "PACK",
  "CAN",
  "CUP",
] as const;

export type Unit = (typeof UNIT_CODES)[number];

export type Dimension = "MASS" | "VOLUME";

/**
 * How a unit converts: its dimension and its factor to the dimension's base
 * unit (g, ml). Only G↔KG and ML↔L convert; every other unit is `null` and
 * stays separate when amounts are combined.
 */
export const UNIT_DIMENSION: Record<
  Unit,
  { dimension: Dimension; factor: number } | null
> = {
  G: { dimension: "MASS", factor: 1 },
  KG: { dimension: "MASS", factor: 1000 },
  ML: { dimension: "VOLUME", factor: 1 },
  L: { dimension: "VOLUME", factor: 1000 },
  TSP: null,
  TBSP: null,
  PINCH: null,
  PIECE: null,
  CLOVE: null,
  SLICE: null,
  BUNCH: null,
  PACK: null,
  CAN: null,
  CUP: null,
};

export function isUnitCode(value: unknown): value is Unit {
  return (
    typeof value === "string" &&
    (UNIT_CODES as readonly string[]).includes(value)
  );
}

/** class-validator: the value is one of UNIT_CODES. */
export function IsUnitCode(options?: ValidationOptions): PropertyDecorator {
  return IsIn(UNIT_CODES as unknown as string[], {
    message: `$property must be one of: ${UNIT_CODES.join(", ")}`,
    ...options,
  });
}
