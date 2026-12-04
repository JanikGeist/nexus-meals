import { ApiPropertyOptional, OmitType, PartialType } from "@nestjs/swagger";
import { IsDateString, ValidateIf } from "class-validator";
import { SaveRecipeDto } from "./save-recipe.dto";

/**
 * Body of PATCH /recipes/:id: only the fields sent change. `ingredients` and
 * `steps` replace their whole list when sent. The cover image is never touched
 * here (that is what PUT and the web app's image upload are for), so an edit
 * that forgets it can't remove it. Required fields can't be cleared with null.
 */
export class UpdateRecipeDto extends PartialType(
  OmitType(SaveRecipeDto, ["imageFileId"] as const),
) {
  @ApiPropertyOptional({
    format: "date-time",
    description:
      "The recipe's updatedAt as the caller last read it; the change is refused with 409 (recipe-changed) if the recipe changed since",
  })
  // IsOptional would also let null through (and `new Date(null)` is 1970, a
  // false 409): only undefined may skip validation.
  @ValidateIf((_, value) => value !== undefined)
  @IsDateString()
  ifUpdatedAt?: string;
}
