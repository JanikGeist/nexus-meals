import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { MAX_SLOTS } from "../../settings/dto/save-slot.dto";

export const MAX_PORTIONS = 20;
export const ONE_OFF_NAME_MAX_LENGTH = 120;
export const ONE_OFF_KCAL_MAX = 10_000;
/** Entries in one cell (a meal on a day), TKT-128. */
export const MAX_CELL_ENTRIES = 20;

const trim = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim() : value;

/** Body of POST /plan/entries: a recipe with portions, or a one-off item. */
export class CreateEntryDto {
  /** A slot id from the week (an opened week; templates have no ids). */
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  weekSlotId!: string;

  /** 1 = Monday … 7 = Sunday. */
  @IsInt()
  @Min(1)
  @Max(7)
  day!: number;

  /** The recipe to plan; use together with portions, never with oneOffName/oneOffKcal. */
  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  recipeId?: string;

  /** Whole portions of the recipe; use together with recipeId. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_PORTIONS)
  portions?: number;

  /** Name of a one-off item; use together with oneOffKcal, never with recipeId/portions. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(ONE_OFF_NAME_MAX_LENGTH)
  oneOffName?: string;

  /** Total kcal of the one-off item; use together with oneOffName. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(ONE_OFF_KCAL_MAX)
  oneOffKcal?: number;
}

/** Only undefined may skip validation: `@IsOptional` would let null through. */
const isGiven = (_: unknown, value: unknown) => value !== undefined;

/**
 * Body of PATCH /plan/entries/:id (a partial update: what is absent stays).
 * portions only for recipe entries, the oneOff fields only for one-offs.
 * weekSlotId/day/position move the entry within its week; position is 0-based
 * in the target cell (clamped).
 */
export class UpdateEntryDto {
  @ApiPropertyOptional({
    type: "integer",
    minimum: 1,
    maximum: MAX_PORTIONS,
    description:
      "New number of whole portions; only for an entry that plans a recipe.",
  })
  @ValidateIf(isGiven)
  @IsInt()
  @Min(1)
  @Max(MAX_PORTIONS)
  portions?: number;

  @ApiPropertyOptional({
    type: String,
    minLength: 1,
    maxLength: ONE_OFF_NAME_MAX_LENGTH,
    description: "New name; only for a one-off entry.",
  })
  @ValidateIf(isGiven)
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(ONE_OFF_NAME_MAX_LENGTH)
  oneOffName?: string;

  @ApiPropertyOptional({
    type: "integer",
    minimum: 0,
    maximum: ONE_OFF_KCAL_MAX,
    description: "New total kcal; only for a one-off entry.",
  })
  @ValidateIf(isGiven)
  @IsInt()
  @Min(0)
  @Max(ONE_OFF_KCAL_MAX)
  oneOffKcal?: number;

  @ApiPropertyOptional({
    format: "uuid",
    description:
      "Move the entry to this meal (slot id from meals_week); it must belong to the same week as the entry.",
  })
  @ValidateIf(isGiven)
  @IsUUID()
  weekSlotId?: string;

  @ApiPropertyOptional({
    type: "integer",
    minimum: 1,
    maximum: 7,
    description: "Move the entry to this day: 1 = Monday … 7 = Sunday.",
  })
  @ValidateIf(isGiven)
  @IsInt()
  @Min(1)
  @Max(7)
  day?: number;

  @ApiPropertyOptional({
    type: "integer",
    minimum: 0,
    description:
      "0-based place among the entries of the target meal and day (the end if left out).",
  })
  @ValidateIf(isGiven)
  @IsInt()
  @Min(0)
  position?: number;
}

export class ClearEntriesQueryDto {
  /** Only this day (1 = Monday … 7 = Sunday); without it the whole week. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(7)
  day?: number;
}

export class DeleteWeekSlotQueryDto {
  /** Also delete the slot's entries; without it a slot with entries is a 409. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === "true" ? true : value === "false" ? false : value,
  )
  @IsBoolean()
  force?: boolean;
}

export class ReorderWeekSlotsDto {
  @IsArray()
  @ArrayMaxSize(MAX_SLOTS)
  @ArrayUnique()
  @IsUUID("all", { each: true })
  ids!: string[];
}
