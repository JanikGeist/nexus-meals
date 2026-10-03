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
