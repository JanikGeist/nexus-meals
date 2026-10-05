import { Transform, Type } from "class-transformer";
import {
  IsIn,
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
import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsUnitCode, UNIT_CODES, type Unit } from "../../units/units";
import { NAME_MAX_LENGTH, cleanName } from "../ingredient-names";

const clean = ({ value }: { value: unknown }) =>
  typeof value === "string" ? cleanName(value) : value;

export const INGREDIENT_SCOPES = ["all", "global", "private"] as const;
export type IngredientScope = (typeof INGREDIENT_SCOPES)[number];

export class SearchIngredientsDto {
  /** Matches any name (global names in every locale, private names). Empty lists everything in scope. */
  @IsOptional()
  @Transform(clean)
  @IsString()
  @MaxLength(NAME_MAX_LENGTH)
  q?: string;

  @IsOptional()
  @IsIn(INGREDIENT_SCOPES)
  scope?: IngredientScope;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class CreatePrivateIngredientDto {
  /** The ingredient's name as the user would write it, e.g. "Gochujang". */
  @Transform(clean)
  @IsString()
  @MinLength(1)
  @MaxLength(NAME_MAX_LENGTH)
  name!: string;

  /** The unit it is usually measured in. */
  @ApiPropertyOptional({ enum: UNIT_CODES, nullable: true })
  @IsOptional()
  @IsUnitCode()
  defaultUnit?: Unit | null;
}

export class UpdatePrivateIngredientDto {
  @ValidateIf((o: UpdatePrivateIngredientDto) => o.name !== undefined)
  @Transform(clean)
  @IsString()
  @MinLength(1)
  @MaxLength(NAME_MAX_LENGTH)
  name?: string;

  /** null clears the default unit. */
  @IsOptional()
  @IsUnitCode()
  defaultUnit?: Unit | null;
}

export class ReplaceIngredientDto {
  /** The global ingredient that takes the private one's place. */
  @IsUUID()
  globalIngredientId!: string;
}

export class AdminListIngredientsDto {
  @IsOptional()
  @Transform(clean)
  @IsString()
  @MaxLength(NAME_MAX_LENGTH)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class AdminCreateIngredientDto {
  @Transform(clean)
  @IsString()
  @MinLength(1)
  @MaxLength(NAME_MAX_LENGTH)
  nameDe!: string;

  @Transform(clean)
  @IsString()
  @MinLength(1)
  @MaxLength(NAME_MAX_LENGTH)
  nameEn!: string;

  @IsOptional()
  @IsUnitCode()
  defaultUnit?: Unit | null;
}

export class AdminUpdateIngredientDto {
  @ValidateIf((o: AdminUpdateIngredientDto) => o.nameDe !== undefined)
  @Transform(clean)
  @IsString()
  @MinLength(1)
  @MaxLength(NAME_MAX_LENGTH)
  nameDe?: string;

  @ValidateIf((o: AdminUpdateIngredientDto) => o.nameEn !== undefined)
  @Transform(clean)
  @IsString()
  @MinLength(1)
  @MaxLength(NAME_MAX_LENGTH)
  nameEn?: string;

  /** null clears the default unit. */
  @IsOptional()
  @IsUnitCode()
  defaultUnit?: Unit | null;
}
