import { Prisma } from "@prisma/client";

export const OWNER = "11111111-1111-1111-1111-111111111111";
export const OTHER = "22222222-2222-2222-2222-222222222222";
export const RECIPE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const ONION = "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b";
export const MY_STOCK = "0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c";

/** A recipe row as Prisma returns it with lines (+ ingredient names) and steps. */
export function recipeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: RECIPE_ID,
    ownerUserId: OWNER,
    title: "Onion soup",
    descriptionMd: "**Hot**",
    excerpt: "Hot",
    basePortions: 4,
    kcalPerPortion: 320,
    timeMinutes: 45,
    imageFileId: null as string | null,
    createdAt: new Date("2026-10-01T10:00:00Z"),
    updatedAt: new Date("2026-10-02T10:00:00Z"),
    lines: [
      {
        id: "l1",
        recipeId: RECIPE_ID,
        position: 0,
        ingredientId: ONION,
        amount: new Prisma.Decimal("0.500"),
        unit: "KG",
        note: "sliced",
        ingredient: {
          id: ONION,
          ownerUserId: null,
          names: [
            { locale: "de", name: "Zwiebel" },
            { locale: "en", name: "Onion" },
          ],
        },
      },
      {
        id: "l2",
        recipeId: RECIPE_ID,
        position: 1,
        ingredientId: MY_STOCK,
        amount: null,
        unit: null,
        note: null,
        ingredient: {
          id: MY_STOCK,
          ownerUserId: OWNER,
          names: [{ locale: "und", name: "Omas Brühe" }],
        },
      },
    ],
    steps: [
      { id: "s1", recipeId: RECIPE_ID, position: 0, text: "Slice the onions." },
      { id: "s2", recipeId: RECIPE_ID, position: 1, text: "Simmer." },
    ],
    ...overrides,
  };
}
