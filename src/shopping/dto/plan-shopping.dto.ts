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
import { ApiProperty } from "@nestjs/swagger";
import { WeekQueryDto } from "../../plan/dto/week-selector.dto";

export const MAX_SHOPPING_PORTIONS = 100;

/**
 * Query of GET /shopping/plan-candidates: the week by `isoYear` + `isoWeek` (as
 * the web app sends it) or by any `date` inside it (what the AI connector
 * sends; resolveWeek rejects both or neither), and the chosen days.
 */
export class PlanCandidatesQueryDto extends WeekQueryDto {
  @ApiProperty({
    type: String,
    pattern: "^[1-7](,[1-7]){0,6}$",
    example: "1,2,3",
    description:
      'The days to shop for, comma-separated, each 1 = Monday … 7 = Sunday and no day twice, e.g. "1,2,3" or "5" (a whole week is "1,2,3,4,5,6,7").',
  })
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

/** What the service needs once the week is resolved. */
export interface PlanCandidatesQuery {
  isoYear: number;
  isoWeek: number;
  days: number[];
}

export class RecipePortionsDto {
  @ApiProperty({
    format: "uuid",
    description: "A recipe id from the candidates.",
  })
  @IsUUID()
  recipeId!: string;

  @ApiProperty({
    type: "integer",
    minimum: 0,
    maximum: MAX_SHOPPING_PORTIONS,
    description:
      "Portions to buy for (the recipe's ingredients are scaled from its base portions); 0 adds nothing.",
  })
  @IsInt()
  @Min(0)
  @Max(MAX_SHOPPING_PORTIONS)
  portions!: number;
}

/** Body of POST /shopping/add-from-plan. */
export class AddFromPlanDto {
  @ApiProperty({
    type: [String],
    format: "uuid",
    maxItems: 200,
    description:
      "Entry ids (the entryIds of meals_shopping_plan_candidates) to add: recipe entries and one-off entries; every recipe among them needs an item in portions.",
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsUUID("all", { each: true })
  entryIds!: string[];

  @ApiProperty({
    type: [RecipePortionsDto],
    maxItems: 200,
    description:
      "The portions to buy for per recipe (from plannedPortions of meals_shopping_plan_candidates, or what the user asks); one item per recipe among the entries.",
  })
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
  /** e.g. "Mon, Wed" */
  days!: string;
}

export class PlanOneOffCandidate {
  /** The one-off's name (as first planned). */
  name!: string;
  /** How often it is planned in the selected days. */
  count!: number;
  entryIds!: string[];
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
