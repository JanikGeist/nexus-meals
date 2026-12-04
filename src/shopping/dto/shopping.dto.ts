import { Transform } from "class-transformer";
import {
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from "class-validator";
import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsAmount } from "../../common/amount";
import { IsUnitCode, UNIT_CODES, type Unit } from "../../units/units";

export const ITEM_TEXT_MAX_LENGTH = 120;

const trim = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim() : value;

/**
 * Body of POST /shopping/items: an ingredient (amount optional; an amount
 * needs a unit) or a free-text item. Exactly one of ingredientId / text.
 */
export class AddItemDto {
  /** An ingredient id from the ingredient search; send this or text, not both. */
  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional()
  @IsUUID()
  ingredientId?: string;

  /** Decimal string or number > 0, at most 3 decimals. */
  @ApiPropertyOptional({
    type: String,
    description:
      'Amount > 0 with at most 3 decimals, e.g. "2" or "0.5"; needs a unit.',
  })
  @IsOptional()
  @IsAmount()
  amount?: string | number;

  @ApiPropertyOptional({ enum: UNIT_CODES })
  @IsOptional()
  @IsUnitCode()
  unit?: Unit;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(ITEM_TEXT_MAX_LENGTH)
  text?: string;
}

/**
 * Body of PATCH /shopping/lines/:id. amount/unit only on lines that hold own
 * items only (the line is re-added and may merge); text only on free-text lines.
 */
export class UpdateLineDto {
  @IsOptional()
  @IsBoolean()
  ticked?: boolean;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Amount > 0 with at most 3 decimals, e.g. "2" or "0.5".',
  })
  @IsOptional()
  @IsAmount()
  amount?: string | number | null;

  @ApiPropertyOptional({ enum: UNIT_CODES, nullable: true })
  @IsOptional()
  @IsUnitCode()
  unit?: Unit | null;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(ITEM_TEXT_MAX_LENGTH)
  text?: string;
}

// Response shapes, for the OpenAPI document.

export class LineSourceView {
  kind!: "PLAN" | "OWN";
  recipeTitle!: string | null;
  portions!: number | null;
  /** e.g. "Mon, Tue" */
  days!: string | null;
  /** The contribution's exact amount and unit as added. */
  quantity!: string | null;
  unit!: string | null;
}

export class ShoppingLineView {
  id!: string;
  ingredientId!: string | null;
  /** Ingredient display name, or the free text. */
  name!: string;
  /** Rounded for display; null when the line has no amount. */
  quantity!: string | null;
  /** Unit code of the display quantity (G, KG, PIECE, …). */
  unit!: string | null;
  /** Exact amount in g (MASS), ml (VOLUME) or the unit; null without amount. */
  exactQuantity!: string | null;
  dimensionKey!: string | null;
  ticked!: boolean;
  /** Free text, or only own items contributed: amount and unit are editable. */
  isOwnItem!: boolean;
  sources!: LineSourceView[];
}

export class ShoppingListView {
  /** Unticked first, by name (lines of one ingredient together). */
  lines!: ShoppingLineView[];
  counts!: { total: number; ticked: number };
}

export class RemovedCount {
  removed!: number;
}

/** What `POST /shopping/remove-ticked` would remove: the approval page shows it. */
export class TickedLinesView {
  /** E.g. "3 ticked lines". */
  title!: string;
  /** The names of the ticked lines, shortened to fit one line. */
  summary!: string;
  count!: number;
}
