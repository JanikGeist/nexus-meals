import { readFileSync } from "node:fs";
import { join } from "node:path";

// No database runs in CI, so this pins the parts of the ingredients migration
// that the name-uniqueness rules depend on.
const sql = readFileSync(
  join(
    __dirname,
    "../../prisma/migrations/20261002100000_ingredients/migration.sql",
  ),
  "utf8",
);

describe("ingredients migration", () => {
  it("compares normalised names with a binary collation", () => {
    expect(sql).toMatch(
      /`name_normalized` VARCHAR\(120\) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL/,
    );
  });

  it("enforces one name per scope, locale and normalised name", () => {
    expect(sql).toContain(
      "UNIQUE INDEX `ingredient_names_scope_key_locale_name_normalized_key`(`scope_key`, `locale`, `name_normalized`)",
    );
  });

  it("matches seeded rows by BLS code", () => {
    expect(sql).toContain(
      "UNIQUE INDEX `ingredients_source_source_code_key`(`source`, `source_code`)",
    );
  });

  it("deletes names with their ingredient", () => {
    expect(sql).toMatch(
      /FOREIGN KEY \(`ingredient_id`\) REFERENCES `ingredients`\(`id`\) ON DELETE CASCADE/,
    );
  });
});

describe("recipes migration", () => {
  const recipes = readFileSync(
    join(
      __dirname,
      "../../prisma/migrations/20261002200000_recipes/migration.sql",
    ),
    "utf8",
  );

  it("drops a deleted ingredient's lines, not the recipe", () => {
    expect(recipes).toMatch(
      /FOREIGN KEY \(`ingredient_id`\) REFERENCES `ingredients`\(`id`\) ON DELETE CASCADE/,
    );
    expect(recipes).not.toMatch(/ALTER TABLE `recipes`/);
  });

  it("deletes lines and steps with their recipe", () => {
    expect(recipes).toMatch(
      /`recipe_ingredients_recipe_id_fkey` FOREIGN KEY \(`recipe_id`\) REFERENCES `recipes`\(`id`\) ON DELETE CASCADE/,
    );
    expect(recipes).toMatch(
      /`recipe_steps_recipe_id_fkey` FOREIGN KEY \(`recipe_id`\) REFERENCES `recipes`\(`id`\) ON DELETE CASCADE/,
    );
  });

  it("stores amounts as DECIMAL(10,3)", () => {
    expect(recipes).toContain("`amount` DECIMAL(10, 3) NULL");
  });
});

describe("meal slot templates migration", () => {
  const slots = readFileSync(
    join(
      __dirname,
      "../../prisma/migrations/20261003000000_meal_slot_templates/migration.sql",
    ),
    "utf8",
  );

  it("compares normalised slot names with a binary collation", () => {
    expect(slots).toMatch(
      /`name_normalized` VARCHAR\(40\) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL/,
    );
  });

  it("keeps slot names unique per user", () => {
    expect(slots).toContain(
      "UNIQUE INDEX `meal_slot_templates_owner_user_id_name_normalized_key`(`owner_user_id`, `name_normalized`)",
    );
  });
});

describe("week plan migration", () => {
  const plan = readFileSync(
    join(
      __dirname,
      "../../prisma/migrations/20261003100000_week_plan/migration.sql",
    ),
    "utf8",
  );

  it("blocks deleting a planned recipe without converting its entries", () => {
    expect(plan).toMatch(
      /FOREIGN KEY \(`recipe_id`\) REFERENCES `recipes`\(`id`\) ON DELETE RESTRICT/,
    );
  });

  it("deletes slots with their week and entries with their slot", () => {
    expect(plan).toMatch(
      /FOREIGN KEY \(`week_id`\) REFERENCES `plan_weeks`\(`id`\) ON DELETE CASCADE/,
    );
    expect(plan).toMatch(
      /FOREIGN KEY \(`week_slot_id`\) REFERENCES `plan_week_slots`\(`id`\) ON DELETE CASCADE/,
    );
  });

  it("keeps one week per user and ISO week", () => {
    expect(plan).toContain(
      "UNIQUE INDEX `plan_weeks_owner_user_id_iso_year_iso_week_key`(`owner_user_id`, `iso_year`, `iso_week`)",
    );
  });
});

describe("shopping list migration", () => {
  const shopping = readFileSync(
    join(
      __dirname,
      "../../prisma/migrations/20261003200000_shopping_list/migration.sql",
    ),
    "utf8",
  );

  it("keeps one list per user", () => {
    expect(shopping).toContain(
      "UNIQUE INDEX `shopping_lists_owner_user_id_key`(`owner_user_id`)",
    );
  });

  it("drops a deleted ingredient's lines and a line's sources with it", () => {
    expect(shopping).toMatch(
      /FOREIGN KEY \(`ingredient_id`\) REFERENCES `ingredients`\(`id`\) ON DELETE CASCADE/,
    );
    expect(shopping).toMatch(
      /FOREIGN KEY \(`line_id`\) REFERENCES `shopping_lines`\(`id`\) ON DELETE CASCADE/,
    );
  });
});

describe("plan entry added-to-shopping migration", () => {
  it("adds a nullable timestamp", () => {
    const sql = readFileSync(
      join(
        __dirname,
        "../../prisma/migrations/20261003300000_plan_entry_added_to_shopping/migration.sql",
      ),
      "utf8",
    );
    expect(sql).toContain("ADD COLUMN `added_to_shopping_at` DATETIME(3) NULL");
  });
});
