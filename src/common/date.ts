/**
 * Calendar days in nexus-meals are Berlin days: "today" for the week plan and
 * the shopping list flips at midnight Europe/Berlin, not at midnight UTC.
 *
 * A day is carried as a UTC-midnight Date, matching the semantics of Prisma
 * `@db.Date` columns (a date with no time zone, read back as UTC midnight).
 */
export const TIME_ZONE = "Europe/Berlin";

const berlinDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The Berlin calendar day of an instant, as "YYYY-MM-DD". */
export function berlinDayOf(instant: Date): string {
  const parts = Object.fromEntries(
    berlinDay.formatToParts(instant).map((p) => [p.type, p.value]),
  );
  return `${parts["year"]}-${parts["month"]}-${parts["day"]}`;
}

/** Today in Berlin as a UTC-midnight Date. */
export function todayBerlin(now: Date = new Date()): Date {
  return toDateOnly(berlinDayOf(now));
}

/** Converts a "YYYY-MM-DD" day string to a UTC-midnight Date. */
export function toDateOnly(day: string): Date {
  const d = new Date(`${day}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(d.getTime())) {
    throw new RangeError(`Invalid date-only value: ${day}`);
  }
  return d;
}

/** Adds a whole number of days to a UTC-midnight Date, returning a new Date. */
export function addDays(date: Date, days: number): Date {
  const d = new Date(date.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

/** Formats a UTC-midnight Date as "YYYY-MM-DD". */
export function formatDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}
