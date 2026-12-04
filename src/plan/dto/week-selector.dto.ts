import { Type } from "class-transformer";
import { IsInt, IsOptional, IsString, ValidateBy } from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";
import { formatDay, toDateOnly } from "../../common/date";

/** A real calendar day as "YYYY-MM-DD" (2026-02-30 is not one). */
function IsCalendarDay(): PropertyDecorator {
  return ValidateBy({
    name: "isCalendarDay",
    validator: {
      validate: (value: unknown) => {
        if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
          return false;
        }
        try {
          return formatDay(toDateOnly(value)) === value;
        } catch {
          return false;
        }
      },
      defaultMessage: () => "date must be a real day as YYYY-MM-DD",
    },
  });
}

const DATE_DESCRIPTION =
  "A day inside the week as YYYY-MM-DD (Europe/Berlin calendar, weeks start on Monday), e.g. today's date from nexus_whoami. " +
  "Pass either date or isoYear and isoWeek, never both.";
const YEAR_DESCRIPTION =
  "ISO week-numbering year, e.g. 2026; goes together with isoWeek. Pass either isoYear and isoWeek or date, never both.";
const WEEK_DESCRIPTION =
  "ISO week number, 1-52 or 1-53; goes together with isoYear. Pass either isoYear and isoWeek or date, never both.";

/**
 * Which week an AI-only week route means: `date` (any day in it) or `isoYear`
 * with `isoWeek`. The either/or is checked in resolveWeek (it is a 400 with
 * Problem Details), since a schema can't say it.
 */
export class WeekQueryDto {
  @ApiPropertyOptional({ description: DATE_DESCRIPTION, example: "2026-12-04" })
  @IsOptional()
  @IsString()
  @IsCalendarDay()
  date?: string;

  @ApiPropertyOptional({ description: YEAR_DESCRIPTION, example: 2026 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  isoYear?: number;

  @ApiPropertyOptional({ description: WEEK_DESCRIPTION, example: 49 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  isoWeek?: number;
}

/** The same selection in a JSON body (numbers stay numbers). */
export class WeekBodyDto {
  @ApiPropertyOptional({ description: DATE_DESCRIPTION, example: "2026-12-04" })
  @IsOptional()
  @IsString()
  @IsCalendarDay()
  date?: string;

  @ApiPropertyOptional({ description: YEAR_DESCRIPTION, example: 2026 })
  @IsOptional()
  @IsInt()
  isoYear?: number;

  @ApiPropertyOptional({ description: WEEK_DESCRIPTION, example: 49 })
  @IsOptional()
  @IsInt()
  isoWeek?: number;
}
