import { OmitType, PartialType } from "@nestjs/swagger";
import { SaveRecipeDto } from "./save-recipe.dto";

/**
 * Body of PATCH /recipes/:id: only the fields sent change. `ingredients` and
 * `steps` replace their whole list when sent. The cover image is never touched
 * here (that is what PUT and the web app's image upload are for), so an edit
 * that forgets it can't remove it. Required fields can't be cleared with null.
 */
export class UpdateRecipeDto extends PartialType(
  OmitType(SaveRecipeDto, ["imageFileId"] as const),
) {}
