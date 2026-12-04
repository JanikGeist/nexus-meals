import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";
import { RecipeLineDto } from "./recipe-line.dto";

const trim = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim() : value;

const trimEach = ({ value }: { value: unknown }) =>
  Array.isArray(value)
    ? value.map((v: unknown) => (typeof v === "string" ? v.trim() : v))
    : value;

/**
 * Body of POST /recipes and PUT /recipes/:id. PUT replaces the whole recipe:
 * an omitted optional field is cleared. Line and step order is array order.
 * The limits keep the largest recipe well under the 1 MB body limit.
 */
export class SaveRecipeDto {
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  title!: string;

  /** Markdown, stored as sent. */
  @IsOptional()
  @IsString()
  @MaxLength(20_000)
  descriptionMd?: string | null;

  @IsInt()
  @Min(1)
  basePortions!: number;

  @IsInt()
  @Min(0)
  @Max(5_000)
  kcalPerPortion!: number;

  /**
   * Cover image: the id of an image in the caller's Files (uploaded there by
   * the browser). Omitted or null removes the cover; the file itself stays.
   */
  @ApiPropertyOptional({ format: "uuid", nullable: true })
  @IsOptional()
  @IsUUID()
  imageFileId?: string | null;

  /** Total time in minutes. */
  @IsOptional()
  @IsInt()
  @Min(0)
  timeMinutes?: number | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => RecipeLineDto)
  ingredients?: RecipeLineDto[];

  /** Plain text, one entry per step. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @Transform(trimEach)
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(4_000, { each: true })
  steps?: string[];
}
