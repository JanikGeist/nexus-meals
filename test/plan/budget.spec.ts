import { budgetStatus } from "../../src/plan/budget";

describe("budgetStatus", () => {
  it.each([
    [0, 1000, true, "EMPTY"],
    [500, 1000, true, "EMPTY"],
    [0, 1000, false, "OK"],
    [500, 1000, false, "OK"],
    [1000, 1000, false, "OK"],
    [1001, 1000, false, "WARN"],
    [1100, 1000, false, "WARN"],
    [1101, 1000, false, "OVER"],
    [2000, 1000, false, "OVER"],
    [0, 0, false, "OK"],
    [1, 0, false, "OVER"],
  ])("%i of %i (empty: %s) is %s", (kcal, target, empty, status) => {
    expect(budgetStatus(kcal, target, empty)).toBe(status);
  });
});
