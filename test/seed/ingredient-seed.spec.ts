import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  seedIngredients,
  validateSeedEntries,
  type SeedEntry,
} from "../../src/seed/ingredient-seed";
import { FakeCatalog } from "./fake-catalog";

const ENTRIES: SeedEntry[] = [
  { blsCode: "G480100", de: "Zwiebel", en: "Onion", defaultUnit: "PIECE" },
  { blsCode: "G490100", de: "Knoblauch", en: "Garlic", defaultUnit: "CLOVE" },
  { blsCode: "Q630000", de: "Butter", en: "Butter" },
];

describe("validateSeedEntries", () => {
  it("accepts the shipped catalog (~300 curated ingredients)", () => {
    const json: unknown = JSON.parse(
      readFileSync(join(__dirname, "../../seed/ingredients.bls.json"), "utf8"),
    );
    const entries = validateSeedEntries(json);
    expect(entries.length).toBeGreaterThanOrEqual(250);
    expect(entries.length).toBeLessThanOrEqual(400);
  });

  it("cleans names and keeps the default unit", () => {
    expect(
      validateSeedEntries([
        { blsCode: "M3A4300", de: "  Feta ", en: "Feta", defaultUnit: "G" },
      ]),
    ).toEqual([
      { blsCode: "M3A4300", de: "Feta", en: "Feta", defaultUnit: "G" },
    ]);
  });

  it("reports every problem at once", () => {
    let message = "";
    try {
      validateSeedEntries([
        { blsCode: "G480100", de: "Zwiebel", en: "Onion" },
        { blsCode: "G480100", de: "Zwiebeln", en: "Onions" },
        { blsCode: "G490100", de: "zwiebel", en: "Garlic" },
        { blsCode: "nope", de: "x", en: "y" },
        { blsCode: "Q630000", de: "", en: "Butter", defaultUnit: "OUNCE" },
        "not an object",
      ]);
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain("entry 1 (G480100): duplicate blsCode");
    expect(message).toContain('entry 2 (G490100): duplicate de name "zwiebel"');
    expect(message).toContain('entry 3: blsCode "nope" is not a BLS code');
    expect(message).toContain("entry 4 (Q630000): missing de name");
    expect(message).toContain(
      'entry 4 (Q630000): defaultUnit "OUNCE" is not a unit code',
    );
    expect(message).toContain("entry 5: not an object");
  });

  it("rejects anything but an array", () => {
    expect(() => validateSeedEntries({})).toThrow("must be a JSON array");
  });
});

describe("seedIngredients", () => {
  let catalog: FakeCatalog;
  let log: jest.Mock;

  beforeEach(() => {
    catalog = new FakeCatalog();
    log = jest.fn();
  });

  it("inserts global ingredients with de and en names", async () => {
    const result = await seedIngredients(catalog.client(), ENTRIES, log);

    expect(result).toEqual({ inserted: 3, skipped: 0, present: 0 });
    expect(catalog.ingredients[0]).toMatchObject({
      ownerUserId: null,
      defaultUnit: "PIECE",
      source: "BLS",
      sourceCode: "G480100",
      sourceVersion: "4.0",
    });
    expect(catalog.names.filter((n) => n.ingredientId === "ing-1")).toEqual([
      {
        ingredientId: "ing-1",
        scopeKey: "GLOBAL",
        locale: "de",
        name: "Zwiebel",
        nameNormalized: "zwiebel",
      },
      {
        ingredientId: "ing-1",
        scopeKey: "GLOBAL",
        locale: "en",
        name: "Onion",
        nameNormalized: "onion",
      },
    ]);
    expect(log).toHaveBeenLastCalledWith(
      "seed: inserted 3, skipped 0, already present 0",
    );
  });

  it("is idempotent", async () => {
    await seedIngredients(catalog.client(), ENTRIES, log);
    const second = await seedIngredients(catalog.client(), ENTRIES, log);

    expect(second).toEqual({ inserted: 0, skipped: 0, present: 3 });
    expect(catalog.ingredients).toHaveLength(3);
  });

  it("never overwrites an ingredient an admin renamed", async () => {
    catalog.insert(
      {
        ownerUserId: null,
        defaultUnit: "G",
        source: "BLS",
        sourceCode: "G480100",
        sourceVersion: "4.0",
      },
      [
        {
          scopeKey: "GLOBAL",
          locale: "de",
          name: "Gemüsezwiebel",
          nameNormalized: "gemüsezwiebel",
        },
        {
          scopeKey: "GLOBAL",
          locale: "en",
          name: "Spanish onion",
          nameNormalized: "spanish onion",
        },
      ],
    );

    const result = await seedIngredients(catalog.client(), ENTRIES, log);

    expect(result).toEqual({ inserted: 2, skipped: 0, present: 1 });
    expect(catalog.updates).toEqual([]);
    expect(catalog.ingredients[0]?.defaultUnit).toBe("G");
    expect(catalog.names.map((n) => n.name)).toContain("Spanish onion");
    expect(catalog.names.map((n) => n.name)).not.toContain("Onion");
  });

  it("skips and logs an entry whose name a global ingredient already has", async () => {
    catalog.insert(
      {
        ownerUserId: null,
        defaultUnit: null,
        source: null,
        sourceCode: null,
        sourceVersion: null,
      },
      [
        {
          scopeKey: "GLOBAL",
          locale: "en",
          name: "garlic",
          nameNormalized: "garlic",
        },
      ],
    );

    const result = await seedIngredients(catalog.client(), ENTRIES, log);

    expect(result).toEqual({ inserted: 2, skipped: 1, present: 0 });
    expect(log).toHaveBeenCalledWith(
      'seed: skipped G490100: name already used by a global ingredient (en "Garlic")',
    );
  });

  it("ignores private ingredients with the same name", async () => {
    catalog.insert(
      {
        ownerUserId: "user-1",
        defaultUnit: null,
        source: null,
        sourceCode: null,
        sourceVersion: null,
      },
      [
        {
          scopeKey: "user-1",
          locale: "und",
          name: "Onion",
          nameNormalized: "onion",
        },
      ],
    );

    const result = await seedIngredients(catalog.client(), ENTRIES, log);

    expect(result.inserted).toBe(3);
  });

  it("skips instead of failing when a concurrent insert wins the unique key", async () => {
    // Between the seed's read and its first insert, someone adds the same BLS code.
    catalog.beforeCreate = () => {
      catalog.beforeCreate = undefined;
      catalog.insert(
        {
          ownerUserId: null,
          defaultUnit: null,
          source: "BLS",
          sourceCode: "G480100",
          sourceVersion: "4.0",
        },
        [],
      );
    };

    const result = await seedIngredients(catalog.client(), ENTRIES, log);

    expect(result).toEqual({ inserted: 2, skipped: 1, present: 0 });
    expect(log).toHaveBeenCalledWith(
      "seed: skipped G480100: unique constraint ingredients_source_source_code_key",
    );
  });
});
