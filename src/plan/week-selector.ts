import { BadRequestException } from "@nestjs/common";
import { toDateOnly } from "../common/date";
import { isoWeekOf, type IsoWeek } from "../common/iso-week";

interface WeekSelector {
  date?: string;
  isoYear?: number;
  isoWeek?: number;
}

/**
 * The ISO week a selector names: the week of `date` (Berlin calendar day), or
 * isoYear + isoWeek as given. Both or neither is a 400; whether the week
 * exists is checked by the service (assertWeek).
 */
export function resolveWeek(selector: WeekSelector): IsoWeek {
  const { date, isoYear, isoWeek } = selector;
  const hasPair = isoYear !== undefined || isoWeek !== undefined;
  if (date !== undefined && hasPair) {
    throw new BadRequestException(
      "Send either date or isoYear and isoWeek, not both",
    );
  }
  if (date !== undefined) {
    try {
      return isoWeekOf(toDateOnly(date));
    } catch {
      // A year the calendar helpers can't write (0000, 9999).
      throw new BadRequestException("date is outside the supported weeks");
    }
  }
  if (isoYear === undefined || isoWeek === undefined) {
    throw new BadRequestException(
      hasPair
        ? "isoYear and isoWeek go together"
        : "Send either date or isoYear and isoWeek",
    );
  }
  return { isoYear, isoWeek };
}
