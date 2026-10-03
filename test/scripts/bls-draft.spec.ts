import {
  findColumns,
  isDraftCandidate,
  stripRaw,
  suggestUnit,
  toDraftCsv,
} from "../../scripts/bls-draft";

describe("BLS draft helpers", () => {
  it("drops dishes and cooked states", () => {
    expect(
      isDraftCandidate({
        code: "G490100",
        de: "Knoblauch roh",
        en: "Garlic raw",
      }),
    ).toBe(true);
    expect(
      isDraftCandidate({
        code: "G560900",
        de: "Tomate Konserve",
        en: "Tomato canned",
      }),
    ).toBe(true);
    expect(
      isDraftCandidate({
        code: "G490042",
        de: "Knoblauch geschmort ohne Fett",
        en: "x",
      }),
    ).toBe(false);
    expect(
      isDraftCandidate({
        code: "K110143",
        de: "Kartoffel geschält, druckgedämpft",
        en: "x",
      }),
    ).toBe(true);
    expect(
      isDraftCandidate({
        code: "C350222",
        de: "Reis poliert, gedämpft",
        en: "x",
      }),
    ).toBe(false);
    expect(
      isDraftCandidate({ code: "X9A3050", de: "Grissini", en: "Grissini" }),
    ).toBe(false);
    expect(
      isDraftCandidate({ code: "Y100000", de: "Eintopf", en: "Stew" }),
    ).toBe(false);
  });

  it("strips the raw marker", () => {
    expect(stripRaw("Knoblauch roh")).toBe("Knoblauch");
    expect(stripRaw("Karotte/Möhre, roh")).toBe("Karotte/Möhre");
    expect(stripRaw("Carrot raw")).toBe("Carrot");
    expect(stripRaw("Rohrzucker")).toBe("Rohrzucker");
  });

  it("suggests ml for liquids and g otherwise", () => {
    expect(
      suggestUnit({ code: "Q120000", de: "Olivenöl", en: "Olive oil" }),
    ).toBe("ML");
    expect(
      suggestUnit({ code: "S111000", de: "Zucker weiß", en: "Sugar white" }),
    ).toBe("G");
    expect(
      suggestUnit({
        code: "B106000",
        de: "Vollkornbrot mit Ölsamen",
        en: "Wholemeal bread with oilseeds",
      }),
    ).toBe("G");
  });

  it("writes the CSV with a header and quotes fields that need it", () => {
    expect(
      toDraftCsv([
        { code: "G490100", de: "Knoblauch roh", en: "Garlic raw" },
        { code: "G490042", de: "Knoblauch geschmort", en: "Garlic braised" },
        { code: "M111300", de: "Vollmilch; 3,5 %", en: 'Milk "whole"' },
      ]),
    ).toBe(
      'blsCode;de;en;suggestedDefaultUnit\nG490100;Knoblauch;Garlic;G\nM111300;"Vollmilch; 3,5 %";"Milk ""whole""";ML\n',
    );
  });

  it("finds the columns in either workbook's header", () => {
    expect(
      findColumns([
        undefined,
        "BLS Code",
        "Lebensmittelbezeichnung",
        "Food name",
        "ENERCC",
      ]),
    ).toEqual({ code: 1, de: 2, en: 3 });
    expect(
      findColumns([
        undefined,
        "BLS Code",
        "Lebensmittelbezeichnung",
        "Food Name",
      ]),
    ).toEqual({ code: 1, de: 2, en: 3 });
    expect(findColumns([undefined, "Registerkarte / Worksheet"])).toBeNull();
  });
});
