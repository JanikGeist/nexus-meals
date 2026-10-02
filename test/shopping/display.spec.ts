import { Prisma } from "@prisma/client";
import { compareLines, displayQuantity } from "../../src/shopping/display";

const D = (v: string | number) => new Prisma.Decimal(v);

describe("displayQuantity", () => {
  it.each([
    ["MASS", "300", "300", "G"],
    ["MASS", "299.6", "300", "G"],
    ["MASS", "0.5", "0.5", "G"],
    ["MASS", "1000", "1", "KG"],
    ["MASS", "1250", "1.25", "KG"],
    ["MASS", "1333.333", "1.33", "KG"],
    ["VOLUME", "750", "750", "ML"],
    ["VOLUME", "1500", "1.5", "L"],
    ["PIECE", "1", "1", "PIECE"],
    ["PIECE", "1.2", "2", "PIECE"],
    ["CLOVE", "0.999", "1", "CLOVE"],
    ["CLOVE", "1.002", "1", "CLOVE"],
    ["TBSP", "1.5", "1.5", "TBSP"],
    ["PINCH", "0.333", "0.33", "PINCH"],
  ])("%s %s → %s %s", (key, q, quantity, unit) => {
    expect(displayQuantity(key, D(q))).toEqual({ quantity, unit });
  });

  it("shows no quantity for a line without an amount", () => {
    expect(displayQuantity("NONE", null)).toEqual({
      quantity: null,
      unit: null,
    });
    expect(displayQuantity(null, null)).toEqual({ quantity: null, unit: null });
  });

  it("rounds 3 × 0.333 cloves (0.999) up to 1, not 2", () => {
    expect(displayQuantity("CLOVE", D("0.333").mul(3)).quantity).toBe("1");
  });
});

describe("compareLines", () => {
  const at = (s: number) => new Date(Date.UTC(2026, 9, 1, 0, 0, s));
  it("puts unticked first, groups one ingredient's units, then by age", () => {
    const lines = [
      {
        id: "1",
        name: "Onion",
        ticked: true,
        dimensionKey: "MASS",
        createdAt: at(1),
      },
      {
        id: "2",
        name: "Zucchini",
        ticked: false,
        dimensionKey: "MASS",
        createdAt: at(2),
      },
      {
        id: "3",
        name: "Onion",
        ticked: false,
        dimensionKey: "PIECE",
        createdAt: at(3),
      },
      {
        id: "4",
        name: "Äpfel",
        ticked: false,
        dimensionKey: "MASS",
        createdAt: at(4),
      },
      {
        id: "5",
        name: "Onion",
        ticked: false,
        dimensionKey: "MASS",
        createdAt: at(5),
      },
    ];
    expect([...lines].sort(compareLines).map((l) => l.id)).toEqual([
      "4",
      "5",
      "3",
      "2",
      "1",
    ]);
  });
});
