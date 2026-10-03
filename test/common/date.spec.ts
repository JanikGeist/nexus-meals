import {
  addDays,
  berlinDayOf,
  formatDay,
  toDateOnly,
  todayBerlin,
} from "../../src/common/date";

describe("date helpers", () => {
  it("uses the Berlin day, not the UTC day, around midnight", () => {
    // 23:30 UTC on 1 Oct is 01:30 on 2 Oct in Berlin (CEST, UTC+2).
    expect(berlinDayOf(new Date("2026-10-01T23:30:00Z"))).toBe("2026-10-02");
    // 21:59 UTC is still 23:59 on the same Berlin day.
    expect(berlinDayOf(new Date("2026-10-01T21:59:00Z"))).toBe("2026-10-01");
  });

  it("follows the switch to winter time (CET, UTC+1)", () => {
    expect(berlinDayOf(new Date("2026-12-31T22:59:00Z"))).toBe("2026-12-31");
    expect(berlinDayOf(new Date("2026-12-31T23:00:00Z"))).toBe("2027-01-01");
  });

  it("returns today in Berlin as UTC midnight", () => {
    expect(todayBerlin(new Date("2026-10-01T23:30:00Z"))).toEqual(
      new Date("2026-10-02T00:00:00.000Z"),
    );
  });

  it("parses and formats date-only values", () => {
    const d = toDateOnly("2026-02-28");
    expect(formatDay(d)).toBe("2026-02-28");
    expect(formatDay(addDays(d, 1))).toBe("2026-03-01");
    expect(formatDay(addDays(d, -59))).toBe("2025-12-31");
  });

  it("rejects malformed days", () => {
    expect(() => toDateOnly("2026-13-01")).toThrow(RangeError);
    expect(() => toDateOnly("2026-1-1")).toThrow(RangeError);
    expect(() => toDateOnly("yesterday")).toThrow(RangeError);
  });
});
