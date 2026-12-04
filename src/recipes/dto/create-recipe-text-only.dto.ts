import { OmitType } from "@nestjs/swagger";
import { SaveRecipeDto } from "./save-recipe.dto";

/**
 * Body of POST /recipes/text-only (the AI connector's `recipe_create`): a
 * recipe without a cover, since an AI client has no uploaded image to point
 * at. The same validation as SaveRecipeDto; `imageFileId` is an unknown field.
 */
export class CreateRecipeTextOnlyDto extends OmitType(SaveRecipeDto, [
  "imageFileId",
] as const) {}
