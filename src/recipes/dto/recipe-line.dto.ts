import { Transform } from "class-transformer";
import {
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateBy,
  type ValidationOptions,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsAmount } from "../../common/amount";
import { IsUnitCode, UNIT_CODES, type Unit } from "../../units/units";

const trim = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim() : value;

/**
 * An amount without a unit can't be read ("250 of flour"); a unit alone can
 * ("a pinch of salt"). Checked on `amount`, since `@IsOptional()` on `unit`
 * would skip any rule there exactly when the unit is missing.
 */
function RequiresUnit(options?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    {
      name: "requiresUnit",
      validator: {
        validate: (_value: unknown, args) =>
          (args?.object as { unit?: unknown }).unit != null,
        defaultMessage: () => "unit is required when amount is set",
      },
    },
    options,
  );
}

export class RecipeLineDto {
  /** A global ingredient or one of the caller's private ingredients. */
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  ingredientId!: string;

  /** Decimal string or number, > 0, at most 3 decimals. Requires a unit. */
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Amount > 0 with at most 3 decimals, e.g. "250" or "0.5"; needs a unit.',
  })
  @IsOptional()
  @IsAmount()
  @RequiresUnit()
  amount?: string | number | null;

  /** A unit code (G, KG, ML, L, TSP, TBSP, PINCH, PIECE, CLOVE, SLICE, BUNCH, PACK, CAN, CUP). */
  @ApiPropertyOptional({ enum: UNIT_CODES, nullable: true })
  @IsOptional()
  @IsUnitCode()
  unit?: Unit | null;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  note?: string | null;
}
