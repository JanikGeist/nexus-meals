import { OmitType } from "@nestjs/swagger";
import { UpdateRecipeDto } from "./update-recipe.dto";

/**
 * Body of PATCH /recipes/:id/details (the AI connector's `recipe_update`):
 * the scalar fields only. The content (description, ingredients, steps) has
 * its own route, which needs the user's approval.
 */
export class UpdateRecipeDetailsDto extends OmitType(UpdateRecipeDto, [
  "descriptionMd",
  "ingredients",
  "steps",
] as const) {}
