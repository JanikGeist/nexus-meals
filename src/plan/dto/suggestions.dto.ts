import { Transform, Type } from "class-transformer";
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from "class-validator";
import { MAX_SLOTS } from "../../settings/dto/save-slot.dto";

export class SuggestionsQueryDto {
  /** 1 = Monday … 7 = Sunday. */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(7)
  day!: number;

  /** 0-based index of the meal in the week (its own meals once edited, else the templates). */
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_SLOTS - 1)
  slotPosition!: number;

  /** Only recipes whose title contains this. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  @IsString()
  @MaxLength(200)
  q?: string;
}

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
