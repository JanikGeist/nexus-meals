import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from "class-validator";

export const MAX_SHOPPING_PORTIONS = 100;

export class PlanCandidatesQueryDto {
  @Type(() => Number)
  @IsInt()
  isoYear!: number;

  @Type(() => Number)
  @IsInt()
  isoWeek!: number;

  /** Comma-separated days, 1 = Monday … 7 = Sunday, e.g. "1,2,3". */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string"
      ? value.split(",").map((d) => Number(d.trim()))
      : value,
  )
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(7, { each: true })
  days!: number[];
}

export class RecipePortionsDto {
  @IsUUID()
  recipeId!: string;

  /** Portions to buy for; 0 adds nothing but marks the entries as added. */
  @IsInt()
  @Min(0)
  @Max(MAX_SHOPPING_PORTIONS)
  portions!: number;
}

/** Body of POST /shopping/add-from-plan. */
export class AddFromPlanDto {
  /** Recipe and one-off entries to add; every recipe among them needs portions. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsUUID("all", { each: true })
  entryIds!: string[];

  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => RecipePortionsDto)
  portions!: RecipePortionsDto[];
}

// Response shapes, for the OpenAPI document.

export class PlanCandidate {
  recipeId!: string;
  title!: string;
  basePortions!: number;
  /** Sum of the portions planned in the selected days. */
  plannedPortions!: number;
  /** Entries of this recipe in the selected days, in day order. */
  entryIds!: string[];
  /** Those of them already added to the shopping list. */
  alreadyAddedEntryIds!: string[];
  /** e.g. "Mon, Wed" */
  days!: string;
}

export class PlanOneOffCandidate {
  /** The one-off's name (as first planned). */
  name!: string;
  /** How often it is planned in the selected days. */
  count!: number;
  entryIds!: string[];
  alreadyAddedEntryIds!: string[];
  days!: string;
}

export class PlanCandidates {
  recipes!: PlanCandidate[];
  /** One-offs in the selected days, grouped by name; added as custom items. */
  oneOffs!: PlanOneOffCandidate[];
}

export class AddFromPlanResult {
  /** New lines on the list. */
  linesAdded!: number;
  /** Contributions merged into lines that were already there. */
  linesMerged!: number;
}
