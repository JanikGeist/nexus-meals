import { addDays, formatDay, todayBerlin, toDateOnly } from "./date";

/**
 * ISO 8601 weeks: Monday to Sunday; week 1 is the week with the year's first
 * Thursday, so 2026-12-31 and 2027-01-03 both belong to 2026-W53. Dates are
 * UTC-midnight Dates as in ./date.
 */
export interface IsoWeek {
  isoYear: number;
  isoWeek: number;
}

/** The years the planner accepts; keeps nonsense out of the database. */
export const MIN_ISO_YEAR = 2000;
export const MAX_ISO_YEAR = 2100;

/** 1 = Monday … 7 = Sunday. */
export function isoDayOfWeek(date: Date): number {
  return date.getUTCDay() || 7;
}

/** 52 or 53: a year has 53 weeks when its 28 December is in week 53. */
export function weeksInIsoYear(isoYear: number): number {
  return isoWeekOf(toDateOnly(`${pad(isoYear, 4)}-12-28`)).isoWeek;
}

export function isValidIsoWeek(isoYear: number, isoWeek: number): boolean {
  return (
    Number.isInteger(isoYear) &&
    Number.isInteger(isoWeek) &&
    isoYear >= MIN_ISO_YEAR &&
    isoYear <= MAX_ISO_YEAR &&
    isoWeek >= 1 &&
    isoWeek <= weeksInIsoYear(isoYear)
  );
}

/** The ISO week a day belongs to: the one containing that week's Thursday. */
export function isoWeekOf(date: Date): IsoWeek {
  const thursday = addDays(date, 4 - isoDayOfWeek(date));
  const isoYear = thursday.getUTCFullYear();
  const jan1 = toDateOnly(`${pad(isoYear, 4)}-01-01`);
  const isoWeek =
    1 + Math.floor((thursday.getTime() - jan1.getTime()) / (7 * 86_400_000));
  return { isoYear, isoWeek };
}

/** The Monday of an ISO week (4 January is always in week 1). */
export function mondayOf(isoYear: number, isoWeek: number): Date {
  const jan4 = toDateOnly(`${pad(isoYear, 4)}-01-04`);
  const week1Monday = addDays(jan4, 1 - isoDayOfWeek(jan4));
  return addDays(week1Monday, (isoWeek - 1) * 7);
}

/** The week's 7 days as "YYYY-MM-DD", Monday first. */
export function weekDays(isoYear: number, isoWeek: number): string[] {
  const monday = mondayOf(isoYear, isoWeek);
  return Array.from({ length: 7 }, (_, i) => formatDay(addDays(monday, i)));
}

/** The ISO week of today in Berlin. */
export function currentIsoWeek(now: Date = new Date()): IsoWeek {
  return isoWeekOf(todayBerlin(now));
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, "0");
}
