/**
 * Pure helpers for scripts/draft-bls-mapping.ts, kept apart so they can be
 * unit-tested without reading a workbook.
 */

export interface BlsRow {
  code: string;
  de: string;
  en: string;
}

/** Groups X and Y are composite dishes, not ingredients. */
const DISH_GROUPS = new Set(["X", "Y"]);

/** German words that mark a preparation state; such rows are not shopping ingredients. */
const COOKING_STATES = [
  "gekocht",
  "gebraten",
  "gedünstet",
  "geschmort",
  "gebacken",
  "frittiert",
  "gegrillt",
  "gedämpft",
  "überbacken",
  "gegart",
  "zubereitet",
  "blanchiert",
];

const COOKING_STATE = new RegExp(
  `(^|[^\\p{L}])(${COOKING_STATES.join("|")})`,
  "iu",
);

export function isDraftCandidate(row: BlsRow): boolean {
  return !DISH_GROUPS.has(row.code.charAt(0)) && !COOKING_STATE.test(row.de);
}

/** Drops a trailing raw marker: "Knoblauch roh" → "Knoblauch", "Carrot, raw" → "Carrot". */
export function stripRaw(name: string): string {
  return name.replace(/,?\s+(roh|raw)$/i, "").trim();
}

// Matched at the end of a word: "Olivenöl" and "Vollmilch" are liquids,
// "Ölsamen", "Milchschokolade" and "oilseeds" are not.
const LIQUID =
  /(saft|milch|öl|essig|sahne|brühe|juice|milk|oil|vinegar|cream|stock)(?!\p{L})/iu;
/(saft|milch|öl|essig|sahne|brühe|juice|milk|oil|vinegar|cream|stock)/i;

/** A first guess for the curator: liquids in ml, everything else in g. */
export function suggestUnit(row: BlsRow): "ML" | "G" {
  return LIQUID.test(`${row.de} ${row.en}`) ? "ML" : "G";
}

function csvField(value: string): string {
  return /[;"\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** `blsCode;de;en;suggestedDefaultUnit`, header first. */
export function toDraftCsv(rows: BlsRow[]): string {
  const lines = rows
    .filter(isDraftCandidate)
    .map((r) =>
      [r.code, stripRaw(r.de), stripRaw(r.en), suggestUnit(r)]
        .map(csvField)
        .join(";"),
    );
  return ["blsCode;de;en;suggestedDefaultUnit", ...lines].join("\n") + "\n";
}

/** Finds the column positions of the BLS code and both names in a header row. */
export function findColumns(
  header: unknown[],
): { code: number; de: number; en: number } | null {
  const at = (label: string) =>
    header.findIndex(
      (h) => typeof h === "string" && h.trim().toLowerCase() === label,
    );
  const code = at("bls code");
  const de = at("lebensmittelbezeichnung");
  const en = at("food name");
  return code >= 0 && de >= 0 && en >= 0 ? { code, de, en } : null;
}
