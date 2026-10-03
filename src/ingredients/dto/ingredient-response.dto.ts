// Response shapes, for the OpenAPI document (the Swagger CLI plugin reads *.dto.ts).

export class IngredientHit {
  id!: string;
  /** Display name: English, German fallback; a private ingredient's own name. */
  name!: string;
  scope!: "GLOBAL" | "PRIVATE";
  defaultUnit!: string | null;
  /** Global ingredients only. */
  nameDe?: string;
  /** Global ingredients only. */
  nameEn?: string;
}

export class PrivateIngredientView {
  id!: string;
  name!: string;
  defaultUnit!: string | null;
  /** Number of the user's recipes that use it. */
  usageCount!: number;
}

export class IngredientUsage {
  recipeId!: string;
  title!: string;
}

export class RemovedFromRecipes {
  removedFromRecipes!: number;
}

export class UpdatedRecipes {
  updatedRecipes!: number;
}

export class AdminIngredientView {
  id!: string;
  nameDe!: string | null;
  nameEn!: string | null;
  defaultUnit!: string | null;
  source!: string | null;
  sourceCode!: string | null;
  sourceVersion!: string | null;
  /** Recipes across all users that use it. */
  usageCount!: number;
}

export class AdminIngredientPage {
  items!: AdminIngredientView[];
  total!: number;
  page!: number;
  pageSize!: number;
}
