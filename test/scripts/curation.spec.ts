import {
  autoSuggest,
  emptyState,
  exportSeed,
  findCandidate,
  foldVariants,
  importSeed,
  joinCompounds,
  nameClashes,
  parseDraftCsv,
  rank,
  suggestDefaultUnit,
  suggestNames,
  suggestion,
  variantKey,
  type DraftRow,
} from "../../scripts/curation";

const row = (
  code: string,
  de: string,
  en = de,
  unit: "G" | "ML" = "G",
): DraftRow => ({ code, de, en, unit });

describe("curation helpers", () => {
  it("parses the draft CSV, including quoted fields", () => {
    expect(
      parseDraftCsv(
        'blsCode;de;en;suggestedDefaultUnit\nG480100;Speisezwiebel;Onion;G\nD720600;Flockentorte (Brandmasse);"""Flockentorte"" layer; torte";G\n\nM111300;Vollmilch;Whole milk;ML\n',
      ),
    ).toEqual([
      row("G480100", "Speisezwiebel", "Onion"),
      row(
        "D720600",
        "Flockentorte (Brandmasse)",
        '"Flockentorte" layer; torte',
      ),
      row("M111300", "Vollmilch", "Whole milk", "ML"),
    ]);
  });

  it("folds preparation states and fat grades into one food, plainest first", () => {
    expect(variantKey("Speisezwiebel tiefgefroren")).toBe("speisezwiebel");
    expect(variantKey("Gouda mind. 40 % Fett i. Tr.")).toBe(
      variantKey("Gouda 48 % Fett i. Tr."),
    );
    expect(variantKey("Speisezwiebel Pulver")).not.toBe("speisezwiebel");
    const [onion] = foldVariants([
      row("G480200", "Speisezwiebel tiefgefroren"),
      row("G480100", "Speisezwiebel"),
      row("G480400", "Speisezwiebel getrocknet"),
    ]);
    // The plain food represents the group; the states follow.
    expect(onion!.variants[0]!.code).toBe("G480100");
    expect(onion!.variants).toHaveLength(3);
  });

  it("ranks everyday ingredients above dishes, drinks and fortified products", () => {
    const ranked = rank(
      foldVariants([
        row("D431100", "Marmorkuchen (Rührmasse)"),
        row("N261700", "Pfirsich-Maracuja Fruchtnektar"),
        row(
          "M114300",
          "Vollmilch 3,5 % Fett, laktosefrei, angereichert mit Vitamin D",
        ),
        row("G480100", "Speisezwiebel"),
        row("C217000", "Weizen Kleie"),
        row("K260200", "Kartoffelpuffer tiefgefroren"),
        row("Q120000", "Olivenöl"),
      ]),
    ).map((c) => c.variants[0]!.code);
    expect(ranked.slice(0, 2)).toEqual(["G480100", "Q120000"]);
    expect(ranked.slice(-2)).toEqual(
      expect.arrayContaining(["D431100", "N261700"]),
    );
  });

  it.each([
    [row("G480100", "Speisezwiebel", "Onion"), "Zwiebel", "Onion"],
    [row("G620100", "Karotte/Möhre", "Carrot raw"), "Karotte", "Carrot"],
    [
      row(
        "M402500",
        "Gouda mind. 40 % Fett i. Tr.",
        "Gouda cheese min. 40 % fat in dry matter",
      ),
      "Gouda",
      "Gouda cheese",
    ],
    [
      row("C133000", "Hafer Flocken", "Oat flakes"),
      "Haferflocken",
      "Oat flakes",
    ],
    [
      row("C214100", "Weizen Mehl, Type 405", "Wheat flour, Type 405"),
      "Weizenmehl Type 405",
      "Wheat flour, Type 405",
    ],
    [
      row("U211100", "Rind Filet/Lende", "Beef fillet"),
      "Rinderfilet",
      "Beef fillet",
    ],
    [row("U471100", "Kalb Haxe", "Veal shank"), "Kalbshaxe", "Veal shank"],
    [
      row("E113100", "Hühnerei Eiklar", "Chicken egg white"),
      "Eiweiß",
      "Egg white",
    ],
    [
      row("G543100", "Gemüsepaprika rot", "Sweet pepper red, raw"),
      "Paprika rot",
      "Red bell pepper",
    ],
    [row("H725100", "Linse reif", "Lentil mature"), "Linse", "Lentil"],
  ])("suggests friendly names for %s", (r, de, en) => {
    expect(suggestNames(r)).toEqual({ de, en });
  });

  it("finds by name start, then word start, then substring", () => {
    const ranked = rank(
      foldVariants([
        row("G490100", "Knoblauch", "Garlic"),
        row("G470100", "Porree/Lauch", "Leek"),
        row("G482100", "Frühlingszwiebel/Lauchzwiebel", "Spring onion"),
      ]),
    );
    expect(findCandidate(ranked, "lauch")?.variants[0]!.code).toBe("G470100");
    expect(findCandidate(ranked, "LAUCHZ")?.variants[0]!.code).toBe("G482100");
    expect(findCandidate(ranked, "garl")?.variants[0]!.code).toBe("G490100");
    expect(findCandidate(ranked, "nob")?.variants[0]!.code).toBe("G490100");
    expect(
      findCandidate(ranked, "lauch", "porree/lauch")?.variants[0]!.code,
    ).toBe("G482100");
    expect(findCandidate(ranked, "xyz")).toBeUndefined();
    expect(findCandidate(ranked, "  ")).toBeUndefined();
  });

  it("joins only known compound patterns", () => {
    expect(joinCompounds("Reis Stärke")).toBe("Reisstärke");
    expect(joinCompounds("Reis poliert")).toBe("Reis poliert");
  });

  it.each([
    ["Knoblauch", "CLOVE"],
    ["Knoblauchbutter/Kräuterbutter", "G"],
    ["Petersilienblatt", "BUNCH"],
    ["Basilikum getrocknet", "PINCH"],
    ["Speisezwiebel", "PIECE"],
    ["Apfel", "PIECE"],
    ["Apfelessig", "ML"],
    ["Pfefferschote rot", "PIECE"],
    ["Pfeffer schwarz, getrocknet", "PINCH"],
    ["Speisesalz jodiert/Jodsalz", "PINCH"],
    ["Speisezwiebel Pulver", "PINCH"],
    ["Tomatenmark", "G"],
  ])("suggests a default unit for %s", (de, unit) => {
    const code = /salz|pfeffer|essig|mark/i.test(de)
      ? "R000000"
      : de.startsWith("Basilikum")
        ? "R200000"
        : "G000000";
    expect(suggestDefaultUnit(row(code, de))).toBe(unit);
  });

  it("suggests oils in tablespoons and keeps the draft's ml for liquids", () => {
    expect(suggestDefaultUnit(row("Q120000", "Olivenöl"))).toBe("TBSP");
    expect(
      suggestDefaultUnit(row("M111300", "Vollmilch", "Whole milk", "ML")),
    ).toBe("ML");
  });

  describe("decisions", () => {
    const candidates = rank(
      foldVariants([
        row("G480100", "Speisezwiebel", "Onion"),
        row("R111000", "Speisesalz/Siedesalz/Tafelsalz", "Common salt"),
        row("R114000", "Speisesalz jodiert/Jodsalz", "Common salt"),
        row("G490100", "Knoblauch", "Garlic"),
        row("D431100", "Marmorkuchen (Rührmasse)", "Marble cake"),
      ]),
    );

    it("auto-suggests up to the target and skips name clashes", () => {
      const state = emptyState();
      expect(autoSuggest(state, candidates, 3)).toBe(3);
      const names = Object.values(state.decisions).map((d) => d.de);
      expect(names.filter((n) => n === "Salz")).toHaveLength(1);
      expect(names).not.toContain("Marmorkuchen");
      expect(
        Object.values(state.decisions).every((d) => d.status === "suggested"),
      ).toBe(true);
    });

    it("imports an existing seed file as accepted and keeps it on auto-suggest", () => {
      const state = emptyState();
      importSeed(
        state,
        [
          {
            blsCode: "G480100",
            de: "Zwiebel",
            en: "Onion",
            defaultUnit: "PIECE",
          },
          { blsCode: "Z999999", de: "Extra", en: "Extra" },
        ],
        candidates,
      );
      expect(state.decisions["speisezwiebel"]).toMatchObject({
        status: "accepted",
        de: "Zwiebel",
      });
      expect(state.decisions["code:Z999999"]).toMatchObject({
        status: "accepted",
      });
      autoSuggest(state, candidates, 10);
      expect(state.decisions["speisezwiebel"]!.status).toBe("accepted");
    });

    it("exports accepted entries sorted and validated", () => {
      const state = emptyState();
      state.decisions["a"] = {
        status: "accepted",
        blsCode: "G490100",
        de: "Knoblauch",
        en: "Garlic",
        defaultUnit: "CLOVE",
      };
      state.decisions["b"] = {
        status: "accepted",
        blsCode: "G480100",
        de: "Zwiebel",
        en: "Onion",
      };
      state.decisions["c"] = {
        status: "suggested",
        blsCode: "R111000",
        de: "Salz",
        en: "Salt",
      };
      state.decisions["d"] = {
        status: "rejected",
        blsCode: "D431100",
        de: "Marmorkuchen",
        en: "Marble cake",
      };
      expect(exportSeed(state)).toEqual([
        {
          blsCode: "G490100",
          de: "Knoblauch",
          en: "Garlic",
          defaultUnit: "CLOVE",
        },
        { blsCode: "G480100", de: "Zwiebel", en: "Onion" },
      ]);
      expect(exportSeed(state, true)).toHaveLength(3);
      state.decisions["e"] = {
        status: "accepted",
        blsCode: "G490200",
        de: "zwiebel",
        en: "Onion 2",
      };
      expect(() => exportSeed(state)).toThrow(/duplicate de name "zwiebel"/i);
    });

    it("reports name and code clashes with other chosen decisions", () => {
      const state = emptyState();
      state.decisions["a"] = {
        status: "accepted",
        blsCode: "R111000",
        de: "Salz",
        en: "Salt",
      };
      state.decisions["r"] = {
        status: "rejected",
        blsCode: "X",
        de: "Jodsalz",
        en: "Iodised salt",
      };
      const d = {
        status: "accepted" as const,
        blsCode: "R114000",
        de: "salz",
        en: "Iodised salt",
      };
      expect(nameClashes(state, "b", d)).toEqual(['de "salz" (R111000)']);
      expect(nameClashes(state, "a", { ...d, de: "Salz" })).toEqual([]);
    });

    it("builds a suggestion for a chosen variant", () => {
      const tomato = foldVariants([
        row("G561100", "Tomate", "Tomato"),
        row("G560900", "Tomate Konserve", "Tomato canned"),
      ])[0]!;
      expect(suggestion(tomato, 1)).toMatchObject({
        status: "suggested",
        blsCode: "G560900",
        de: "Tomate Konserve",
      });
    });
  });
});
