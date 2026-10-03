import { toEntryView, weekTotals } from "../../src/plan/week-view";

const SLOTS = [
  { id: "b", name: "Breakfast", kcalTarget: 500, position: 0 },
  { id: "l", name: "Lunch", kcalTarget: 800, position: 1 },
];

const recipe = (
  id: string,
  slot: string,
  day: number,
  kcal: number,
  n: number,
) =>
  toEntryView({
    id,
    weekSlotId: slot,
    day,
    position: 0,
    recipeId: `r-${id}`,
    portions: n,
    oneOffName: null,
    oneOffKcal: null,
    recipe: { title: `Recipe ${id}`, kcalPerPortion: kcal },
  });

describe("toEntryView", () => {
  it("computes a recipe entry's kcal from the live recipe value", () => {
    expect(recipe("1", "b", 1, 250, 2)).toMatchObject({
      kind: "RECIPE",
      title: "Recipe 1",
      kcalPerPortion: 250,
      portions: 2,
      kcal: 500,
    });
  });

  it("shows a one-off with its own name and kcal", () => {
    expect(
      toEntryView({
        id: "x",
        weekSlotId: "b",
        day: 3,
        position: 1,
        recipeId: null,
        portions: null,
        oneOffName: "Apple",
        oneOffKcal: 80,
        recipe: null,
      }),
    ).toEqual({
      id: "x",
      weekSlotId: "b",
      day: 3,
      position: 1,
      kind: "ONE_OFF",
      recipeId: null,
      title: "Apple",
      kcalPerPortion: null,
      portions: null,
      kcal: 80,
    });
  });
});

describe("weekTotals", () => {
  it("sums per slot and day, per day, and for the week", () => {
    const entries = [
      recipe("1", "b", 1, 250, 2), // Mon breakfast 500 of 500 → OK
      recipe("2", "l", 1, 400, 1), // Mon lunch 400 of 800 → OK
      recipe("3", "l", 2, 1000, 1), // Tue lunch 1,000 of 800 → OVER
      recipe("4", "b", 3, 530, 1), // Wed breakfast 530 of 500 → WARN
    ];
    const t = weekTotals(SLOTS, entries);
    expect(t.slots[0]![0]).toEqual({ kcal: 500, target: 500, status: "OK" });
    expect(t.slots[1]![0]).toEqual({ kcal: 400, target: 800, status: "OK" });
    expect(t.slots[0]![2]).toEqual({ kcal: 530, target: 500, status: "WARN" });
    expect(t.slots[1]![1]).toEqual({ kcal: 1000, target: 800, status: "OVER" });
    expect(t.slots[0]![1]).toEqual({ kcal: 0, target: 500, status: "EMPTY" });
    expect(t.days[0]).toEqual({ kcal: 900, target: 1300, status: "OK" });
    expect(t.days[1]).toEqual({ kcal: 1000, target: 1300, status: "OK" });
    expect(t.days[6]).toEqual({ kcal: 0, target: 1300, status: "EMPTY" });
    expect(t.week).toEqual({
      kcal: 2430,
      target: 9100,
      status: "OK",
      avgPerDay: 347,
    });
  });

  it("is all EMPTY for a week without entries, also with template slots", () => {
    const t = weekTotals(
      SLOTS.map((s) => ({ ...s, id: null })),
      [],
    );
    expect(t.slots.flat().every((c) => c.status === "EMPTY")).toBe(true);
    expect(t.week).toMatchObject({ kcal: 0, target: 9100, status: "EMPTY" });
  });
});
