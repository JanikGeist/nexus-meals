import {
  choosePortions,
  inBand,
  rankSuggestions,
  type SuggestionInput,
} from "../../src/plan/suggestions";

// Breakfast 500 / Lunch 800 / Dinner 700 (day target 2,000).
const SLOTS = [
  { kcalTarget: 500, hasEntries: false },
  { kcalTarget: 800, hasEntries: false },
  { kcalTarget: 700, hasEntries: false },
];

const input = (over: Partial<SuggestionInput> = {}): SuggestionInput => ({
  slots: SLOTS,
  slotIndex: 1,
  dayPlannedKcal: 0,
  recipes: [],
  plannedThisWeek: new Map(),
  ...over,
});

describe("rankSuggestions: target", () => {
  it("reserves the other empty meals, so lunch aims at its own 800", () => {
    expect(rankSuggestions(input())).toMatchObject({
      targetKcal: 800,
      dayRemainingKcal: 2000,
      reservedKcal: 1200,
    });
  });

  it("after a 1,000 kcal lunch, dinner aims at 500", () => {
    const r = rankSuggestions(
      input({
        slots: [
          { kcalTarget: 500, hasEntries: true },
          { kcalTarget: 800, hasEntries: true },
          { kcalTarget: 700, hasEntries: false },
        ],
        slotIndex: 2,
        dayPlannedKcal: 500 + 1000,
      }),
    );
    expect(r).toMatchObject({ targetKcal: 500, reservedKcal: 0 });
  });

  it("gives the last open meal the whole rest", () => {
    const r = rankSuggestions(
      input({
        slots: [
          { kcalTarget: 500, hasEntries: true },
          { kcalTarget: 800, hasEntries: false },
          { kcalTarget: 700, hasEntries: true },
        ],
        slotIndex: 1,
        dayPlannedKcal: 300 + 500,
      }),
    );
    expect(r.targetKcal).toBe(1200);
  });

  it("an over-full day aims at 0 and lists the smallest recipes first", () => {
    const r = rankSuggestions(
      input({
        dayPlannedKcal: 1900,
        recipes: [
          { id: "big", title: "Big", kcalPerPortion: 900 },
          { id: "small", title: "Small", kcalPerPortion: 90 },
        ],
      }),
    );
    expect(r.targetKcal).toBe(0);
    expect(r.items.map((i) => [i.recipeId, i.portions, i.inBand])).toEqual([
      ["small", 1, false],
      ["big", 1, false],
    ]);
  });

  it("counts the meal's own entries as planned", () => {
    const r = rankSuggestions(
      input({
        slots: [
          { kcalTarget: 500, hasEntries: false },
          { kcalTarget: 800, hasEntries: true },
          { kcalTarget: 700, hasEntries: false },
        ],
        dayPlannedKcal: 300,
      }),
    );
    expect(r.targetKcal).toBe(500);
  });
});

describe("choosePortions / inBand", () => {
  it("target 800, recipe 420 → 2 portions (840, in band)", () => {
    expect(choosePortions(420, 800)).toBe(2);
    expect(inBand(840, 800)).toBe(true);
  });

  it("target 1,100, recipe 567 → 2 portions", () => {
    expect(choosePortions(567, 1100)).toBe(2);
  });

  it("never goes above 110% when a smaller count stays below", () => {
    // 3 × 300 = 900 is 12.5% over 800, so 2 (600) is chosen.
    expect(choosePortions(300, 800)).toBe(2);
  });

  it("takes 1 portion when even one exceeds 110%", () => {
    expect(choosePortions(1000, 500)).toBe(1);
  });

  it("caps at 3 portions", () => {
    expect(choosePortions(100, 2000)).toBe(3);
  });

  it("stays at 1 portion when 2 would be more than 10% over", () => {
    // target 750: 1 × 500 = 500 (250 under), 2 × 500 = 1,000 (33% over) → 1.
    expect(choosePortions(500, 750)).toBe(1);
  });

  it("takes the closer count below the target when the next is too far over", () => {
    // target 1,000: 2 × 400 = 800, 3 × 400 = 1,200 (20% over) → 2.
    // (An exact tie between two counts would need the larger one 10%+ over,
    // so with at most 3 portions it can't occur; the loop keeps the smaller.)
    expect(choosePortions(400, 1000)).toBe(2);
  });

  it("has inclusive band edges", () => {
    expect(inBand(900, 1000)).toBe(true);
    expect(inBand(899, 1000)).toBe(false);
    expect(inBand(1100, 1000)).toBe(true);
    expect(inBand(1101, 1000)).toBe(false);
    expect(inBand(0, 0)).toBe(false);
  });
});

describe("rankSuggestions: order", () => {
  it("ranks in-band first, then by deviation, then by title; at most 10", () => {
    const recipes = [
      { id: "a", title: "Curry", kcalPerPortion: 420 }, // 2 → 840, dev 40, in band
      { id: "b", title: "Salad", kcalPerPortion: 650 }, // 1 → 650, dev 150, out
      { id: "c", title: "Bowl", kcalPerPortion: 800 }, // 1 → 800, dev 0, in band
      { id: "d", title: "Apple pie", kcalPerPortion: 420 }, // same as Curry
      { id: "z", title: "Water", kcalPerPortion: 0 }, // skipped
      ...Array.from({ length: 12 }, (_, i) => ({
        id: `x${i}`,
        title: `Filler ${i}`,
        kcalPerPortion: 50,
      })),
    ];
    const r = rankSuggestions(
      input({ recipes, plannedThisWeek: new Map([["a", 2]]) }),
    );
    expect(r.items).toHaveLength(10);
    expect(r.items.slice(0, 4).map((i) => i.recipeId)).toEqual([
      "c",
      "d",
      "a",
      "b",
    ]);
    expect(r.items.find((i) => i.recipeId === "a")).toMatchObject({
      portions: 2,
      kcal: 840,
      deviation: 40,
      inBand: true,
      plannedThisWeek: 2,
    });
    expect(r.items.some((i) => i.recipeId === "z")).toBe(false);
    expect(new Set(r.items.map((i) => i.recipeId)).size).toBe(r.items.length);
  });
});
