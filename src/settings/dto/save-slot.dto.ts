import { Transform } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";

export const SLOT_NAME_MAX_LENGTH = 40;
export const SLOT_KCAL_MAX = 5_000;
export const MAX_SLOTS = 8;

const trim = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim() : value;

/** Body of POST /settings/slots. */
export class CreateSlotDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(SLOT_NAME_MAX_LENGTH)
  name!: string;

  /** Whole kcal for this meal; the day budget is the sum of all slots. */
  @IsInt()
  @Min(0)
  @Max(SLOT_KCAL_MAX)
  kcalTarget!: number;
}

/** Body of PATCH /settings/slots/:id: only the fields that change. */
export class UpdateSlotDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(SLOT_NAME_MAX_LENGTH)
  name?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(SLOT_KCAL_MAX)
  kcalTarget?: number;
}

/** Body of PUT /settings/slots/order: every slot id of the caller, in the new order. */
export class ReorderSlotsDto {
  @IsArray()
  @ArrayMaxSize(MAX_SLOTS)
  @ArrayUnique()
  @IsUUID("all", { each: true })
  ids!: string[];
}
