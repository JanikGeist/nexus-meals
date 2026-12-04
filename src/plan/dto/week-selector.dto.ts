import { Type } from "class-transformer";
import {
  IsInt,
  IsString,
  Max,
  Min,
  ValidateBy,
  ValidateIf,
} from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";
import { formatDay, toDateOnly } from "../../common/date";
import { MAX_ISO_YEAR, MIN_ISO_YEAR } from "../../common/iso-week";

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

/** Only undefined may skip validation: `@IsOptional` would let null through. */
const isGiven = (_: unknown, value: unknown) => value !== undefined;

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
  @ApiPropertyOptional({
    type: String,
    format: "date",
    description: DATE_DESCRIPTION,
    example: "2026-12-04",
  })
  @ValidateIf(isGiven)
  @IsString()
  @IsCalendarDay()
  date?: string;

  @ApiPropertyOptional({
    type: "integer",
    minimum: MIN_ISO_YEAR,
    maximum: MAX_ISO_YEAR,
    description: YEAR_DESCRIPTION,
    example: 2026,
  })
  @ValidateIf(isGiven)
  @Type(() => Number)
  @IsInt()
  @Min(MIN_ISO_YEAR)
  @Max(MAX_ISO_YEAR)
  isoYear?: number;

  @ApiPropertyOptional({
    type: "integer",
    minimum: 1,
    maximum: 53,
    description: WEEK_DESCRIPTION,
    example: 49,
  })
  @ValidateIf(isGiven)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(53)
  isoWeek?: number;
}

/** The same selection in a JSON body (numbers stay numbers). */
export class WeekBodyDto {
  @ApiPropertyOptional({
    type: String,
    format: "date",
    description: DATE_DESCRIPTION,
    example: "2026-12-04",
  })
  @ValidateIf(isGiven)
  @IsString()
  @IsCalendarDay()
  date?: string;

  @ApiPropertyOptional({
    type: "integer",
    minimum: MIN_ISO_YEAR,
    maximum: MAX_ISO_YEAR,
    description: YEAR_DESCRIPTION,
    example: 2026,
  })
  @ValidateIf(isGiven)
  @IsInt()
  @Min(MIN_ISO_YEAR)
  @Max(MAX_ISO_YEAR)
  isoYear?: number;

  @ApiPropertyOptional({
    type: "integer",
    minimum: 1,
    maximum: 53,
    description: WEEK_DESCRIPTION,
    example: 49,
  })
  @ValidateIf(isGiven)
  @IsInt()
  @Min(1)
  @Max(53)
  isoWeek?: number;
}
