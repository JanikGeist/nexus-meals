import { budgetStatus } from "../../src/plan/budget";

describe("budgetStatus", () => {
  it.each([
    [0, 1000, true, "EMPTY"],
    [890, 1000, false, "UNDER"],
    [899, 1000, false, "UNDER"],
    [900, 1000, false, "OK"],
    [1000, 1000, false, "OK"],
    [1100, 1000, false, "OK"],
    [1101, 1000, false, "OVER"],
    [1110, 1000, false, "OVER"],
    [0, 1000, false, "UNDER"],
    [0, 0, false, "OK"],
    [1, 0, false, "OVER"],
    [500, 0, true, "EMPTY"],
  ])("%i of %i (empty: %s) is %s", (kcal, target, empty, status) => {
    expect(budgetStatus(kcal, target, empty)).toBe(status);
  });
});
