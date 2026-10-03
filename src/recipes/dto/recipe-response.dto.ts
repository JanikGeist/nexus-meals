// Response shapes, for the OpenAPI document (the Swagger CLI plugin reads *.dto.ts).

export class RecipeLineView {
  ingredientId!: string;
  /** Display name: English, German fallback; a private ingredient's own name. */
  name!: string;
  scope!: "GLOBAL" | "PRIVATE";
  /** Decimal string without trailing zeros, e.g. "0.5", "250". */
  amount!: string | null;
  unit!: string | null;
  note!: string | null;
}

export class RecipeView {
  id!: string;
  title!: string;
  descriptionMd!: string | null;
  basePortions!: number;
  kcalPerPortion!: number;
  timeMinutes!: number | null;
  /**
   * The cover's file in the owner's Files. The edit form sends it back, since
   * PUT replaces the whole recipe and an omitted image means "no cover".
   */
  imageFileId!: string | null;
  /** Cover image, full size; null when there is none. */
  imageUrl!: string | null;
  /** Cover image as a small WebP thumbnail; null when there is none. */
  thumbnailUrl!: string | null;
  ingredients!: RecipeLineView[];
  steps!: string[];
  createdAt!: Date;
  updatedAt!: Date;
}

export class RecipeSummary {
  id!: string;
  title!: string;
  kcalPerPortion!: number;
  basePortions!: number;
  timeMinutes!: number | null;
  /** The description as plain text, shortened for a card; null without one. */
  excerpt!: string | null;
  /** Cover image as a small WebP thumbnail; null when there is none. */
  thumbnailUrl!: string | null;
  updatedAt!: Date;
}

export class RecipePage {
  items!: RecipeSummary[];
  total!: number;
  page!: number;
  pageSize!: number;
}
