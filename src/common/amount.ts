import { Prisma } from "@prisma/client";
import { ValidateBy, type ValidationOptions } from "class-validator";

/** Fits DECIMAL(10,3): up to 7 integer digits and 3 decimals. */
const AMOUNT = /^\d{1,7}(\.\d{1,3})?$/;

/**
 * Parses an amount sent as a decimal string ("0.5") or a JSON number (0.5).
 * Returns null unless it is > 0, has at most 3 decimals and fits the column.
 */
export function parseAmount(value: unknown): Prisma.Decimal | null {
  let text: string;
  if (typeof value === "string") text = value.trim();
  else if (typeof value === "number" && Number.isFinite(value))
    text = String(value);
  else return null;
  if (!AMOUNT.test(text)) return null;
  const amount = new Prisma.Decimal(text);
  return amount.greaterThan(0) ? amount : null;
}

/** An amount as the API returns it: a decimal string without trailing zeros. */
export function formatAmount(amount: Prisma.Decimal | null): string | null {
  return amount === null ? null : amount.toString();
}

/** class-validator: see parseAmount. */
export function IsAmount(options?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    {
      name: "isAmount",
      validator: {
        validate: (value: unknown) => parseAmount(value) !== null,
        defaultMessage: () =>
          "$property must be a number > 0 with at most 3 decimals (max 9999999.999)",
      },
    },
    options,
  );
}
