import { Transform, Type } from "class-transformer";
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from "class-validator";
import {
  ApiProperty,
  ApiPropertyOptional,
  IntersectionType,
} from "@nestjs/swagger";
import { WeekQueryDto } from "./week-selector.dto";
import { MAX_SLOTS } from "../../settings/dto/save-slot.dto";

export class SuggestionsQueryDto {
  @ApiProperty({
    type: "integer",
    minimum: 1,
    maximum: 7,
    description: "The day to fill: 1 = Monday … 7 = Sunday.",
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(7)
  day!: number;

  @ApiProperty({
    type: "integer",
    minimum: 0,
    maximum: MAX_SLOTS - 1,
    description:
      "Which meal to fill, as its 0-based place in the week's meals list from meals_week (0 = the first meal, e.g. breakfast).",
  })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_SLOTS - 1)
  slotPosition!: number;

  @ApiPropertyOptional({
    type: String,
    maxLength: 200,
    description: "Only recipes whose title contains this text.",
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  @IsString()
  @MaxLength(200)
  q?: string;
}

/** The AI-only form of the suggestions: the week by `date` or `isoYear` + `isoWeek`, plus the web route's query. */
export class WeekSuggestionsQueryDto extends IntersectionType(
  WeekQueryDto,
  SuggestionsQueryDto,
) {}

// Response shapes, for the OpenAPI document.

export class SuggestionView {
  recipeId!: string;
  title!: string;
  kcalPerPortion!: number;
  /** Proposed whole portions, 1–3. */
  portions!: number;
  kcal!: number;
  /** |target − kcal| */
  deviation!: number;
  /** kcal within 90–110% of the target; these rank first. */
  inBand!: boolean;
  /** How many entries of this recipe the week already has. */
  plannedThisWeek!: number;
}

export class SuggestionList {
  /** What this meal can take: day left minus the other empty meals' targets. */
  targetKcal!: number;
  dayRemainingKcal!: number;
  reservedKcal!: number;
  /** Best first, at most 10. */
  items!: SuggestionView[];
}
