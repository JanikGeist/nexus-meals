import { formatDay, toDateOnly } from "../../src/common/date";
import {
  currentIsoWeek,
  isValidIsoWeek,
  isoWeekOf,
  mondayOf,
  weekDays,
  weeksInIsoYear,
} from "../../src/common/iso-week";

describe("iso-week", () => {
  it.each([
    ["2026-12-31", 2026, 53],
    ["2027-01-03", 2026, 53],
    ["2027-01-04", 2027, 1],
    ["2025-12-29", 2026, 1],
    ["2026-01-01", 2026, 1],
    ["2026-10-02", 2026, 40],
    ["2024-12-30", 2025, 1],
  ])("%s is in %i-W%i", (day, isoYear, isoWeek) => {
    expect(isoWeekOf(toDateOnly(day))).toEqual({ isoYear, isoWeek });
  });

  it("knows long years", () => {
    expect(weeksInIsoYear(2026)).toBe(53);
    expect(weeksInIsoYear(2020)).toBe(53);
    expect(weeksInIsoYear(2025)).toBe(52);
    expect(weeksInIsoYear(2027)).toBe(52);
  });

  it("validates year and week", () => {
    expect(isValidIsoWeek(2026, 53)).toBe(true);
    expect(isValidIsoWeek(2027, 53)).toBe(false);
    expect(isValidIsoWeek(2026, 0)).toBe(false);
    expect(isValidIsoWeek(1999, 10)).toBe(false);
    expect(isValidIsoWeek(2101, 10)).toBe(false);
  });

  it("finds the Monday and the 7 days, across a year boundary", () => {
    expect(formatDay(mondayOf(2026, 1))).toBe("2025-12-29");
    expect(formatDay(mondayOf(2026, 53))).toBe("2026-12-28");
    expect(weekDays(2026, 53)).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
    ]);
  });

  it("round-trips every week of a range of years", () => {
    for (let y = 2020; y <= 2030; y++) {
      for (let w = 1; w <= weeksInIsoYear(y); w++) {
        expect(isoWeekOf(mondayOf(y, w))).toEqual({ isoYear: y, isoWeek: w });
      }
    }
  });

  it("takes the current week from Berlin's calendar, not UTC", () => {
    // Monday 2026-10-05 00:30 in Berlin is still Sunday 22:30 UTC.
    expect(currentIsoWeek(new Date("2026-10-04T22:30:00Z"))).toEqual({
      isoYear: 2026,
      isoWeek: 41,
    });
    expect(currentIsoWeek(new Date("2026-10-04T21:30:00Z"))).toEqual({
      isoYear: 2026,
      isoWeek: 40,
    });
  });
});
