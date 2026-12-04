import { ApiProperty, PickType } from "@nestjs/swagger";
import { IsDateString } from "class-validator";
import { UpdateRecipeDto } from "./update-recipe.dto";

/**
 * Body of PATCH /recipes/:id/content (the AI connector's
 * `recipe_replace_content`): each field sent replaces the stored one, absent
 * fields stay. `ifUpdatedAt` is required so a stale read can't overwrite a
 * parallel edit.
 */
export class ReplaceRecipeContentDto extends PickType(UpdateRecipeDto, [
  "descriptionMd",
  "ingredients",
  "steps",
] as const) {
  @ApiProperty({
    format: "date-time",
    description:
      "The recipe's updatedAt from meals_recipe; refused with 409 (recipe-changed) if the recipe changed since",
  })
  @IsDateString()
  ifUpdatedAt!: string;
}
