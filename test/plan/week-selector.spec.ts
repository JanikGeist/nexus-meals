import { BadRequestException } from "@nestjs/common";
import { resolveWeek } from "../../src/plan/week-selector";

describe("resolveWeek", () => {
  it.each([
    ["2025-12-29", { isoYear: 2026, isoWeek: 1 }], // Monday of 2026-W01
    ["2025-12-31", { isoYear: 2026, isoWeek: 1 }],
    ["2026-01-01", { isoYear: 2026, isoWeek: 1 }],
    ["2026-12-31", { isoYear: 2026, isoWeek: 53 }],
    ["2027-01-03", { isoYear: 2026, isoWeek: 53 }], // a Sunday
    ["2027-01-04", { isoYear: 2027, isoWeek: 1 }],
    ["2026-12-04", { isoYear: 2026, isoWeek: 49 }],
  ])("maps %s to its ISO week", (date, week) => {
    expect(resolveWeek({ date })).toEqual(week);
  });

  it("takes isoYear and isoWeek as they are", () => {
    expect(resolveWeek({ isoYear: 2026, isoWeek: 53 })).toEqual({
      isoYear: 2026,
      isoWeek: 53,
    });
  });

  it.each([
    ["both", { date: "2026-12-04", isoYear: 2026, isoWeek: 49 }],
    ["date and only a year", { date: "2026-12-04", isoYear: 2026 }],
    ["neither", {}],
    ["only a year", { isoYear: 2026 }],
    ["only a week", { isoWeek: 49 }],
  ])("refuses %s", (_case, selector) => {
    expect(() => resolveWeek(selector)).toThrow(BadRequestException);
  });

  it.each(["0000-01-01", "0000-01-02"])(
    "turns the date %s, whose ISO week is in year -1, into a 400",
    (date) => {
      expect(() => resolveWeek({ date })).toThrow(BadRequestException);
    },
  );
});
