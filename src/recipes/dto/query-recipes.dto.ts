import { Transform, Type } from "class-transformer";
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from "class-validator";

export const RECIPE_SORTS = ["updated", "title"] as const;
export type RecipeSort = (typeof RECIPE_SORTS)[number];

export class QueryRecipesDto {
  /** Matches the title or any ingredient name (global names in every locale, private names). */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  @IsString()
  @MaxLength(200)
  q?: string;

  /** `updated` (most recently updated first, default) or `title` (A–Z). */
  @IsOptional()
  @IsIn(RECIPE_SORTS)
  sort?: RecipeSort;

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
