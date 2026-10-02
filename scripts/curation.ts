/**
 * Pure helpers for scripts/curate-ingredients.ts: turn the ~3,300-row BLS
 * draft into a ranked list of candidates with suggested names and units, and
 * keep the curator's decisions. No I/O here, so it is unit-tested.
 */
import {
  validateSeedEntries,
  type SeedEntry,
} from "../src/seed/ingredient-seed";
import type { Unit } from "../src/units/units";

export interface DraftRow {
  code: string;
  de: string;
  en: string;
  unit: "G" | "ML";
}

/** One food, with its BLS variants (frozen, dried, canned…) folded in. */
export interface Candidate {
  key: string;
  group: string;
  /** Plainest variant first. */
  variants: DraftRow[];
  score: number;
}

export type Status = "accepted" | "suggested" | "rejected";

/** What the curator decided for one candidate (by key). */
export interface Decision {
  status: Status;
  blsCode: string;
  de: string;
  en: string;
  defaultUnit?: Unit;
}

export interface CurationState {
  version: 1;
  decisions: Record<string, Decision>;
}

export const emptyState = (): CurationState => ({ version: 1, decisions: {} });

// ── CSV ────────────────────────────────────────────────────────────────────

/** Parses the draft CSV (`blsCode;de;en;suggestedDefaultUnit`, quoted fields allowed). */
export function parseDraftCsv(csv: string): DraftRow[] {
  const rows: DraftRow[] = [];
  for (const line of csv.split(/\r?\n/).slice(1)) {
    if (!line.trim()) continue;
    const f = splitCsvLine(line);
    if (f.length < 3 || !f[0]) continue;
    rows.push({
      code: f[0],
      de: f[1] ?? "",
      en: f[2] ?? "",
      unit: f[3] === "ML" ? "ML" : "G",
    });
  }
  return rows;
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ";") {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out;
}

// ── Folding variants ───────────────────────────────────────────────────────

/** Preparation/packaging states that make a variant of the same food, not a different one. */
const STATE_WORDS = [
  "roh",
  "frisch",
  "tiefgefroren",
  "konserve",
  "abgetropft",
  "gesäuert",
  "gezuckert",
  "getrocknet",
  "pasteurisiert",
  "ultrahocherhitzt",
  "gegart",
  "ungeschält",
  "geschält",
  "reif",
  "pochiert",
  "gargezogen",
  "druckgedämpft",
  "geröstet",
  "ohne fett",
  "gemahlen",
  "geschrotet",
  "gehackt",
  "mariniert",
];

const STATE_RE = new RegExp(
  `(^|[\\s,])(${STATE_WORDS.join("|")})(?=$|[\\s,])`,
  "giu",
);

/** "mind. 45 % Fett i. Tr." and similar: grades of the same cheese or cream. */
const FAT_RE =
  /,?\s*(mind\.|max\.|höchstens)?\s*\d+([,.]\d+)?\s*%\s*Fett( i\. ?Tr\.)?/giu;

/** "Speisezwiebel tiefgefroren" and "Speisezwiebel getrocknet" both fold to "speisezwiebel". */
export function variantKey(de: string): string {
  return de
    .replace(FAT_RE, " ")
    .replace(STATE_RE, " ")
    .replace(/[,\s]+/g, " ")
    .trim()
    .toLowerCase();
}

/** How many state words a name carries; the plainest variant represents the food. */
function stateCount(de: string): number {
  return (de.match(STATE_RE) ?? []).length + (de.match(/,/g) ?? []).length;
}

export function foldVariants(rows: DraftRow[]): Candidate[] {
  const byKey = new Map<string, DraftRow[]>();
  for (const row of rows) {
    const key = variantKey(row.de);
    byKey.set(key, [...(byKey.get(key) ?? []), row]);
  }
  return [...byKey.entries()].map(([key, variants]) => {
    variants.sort(
      (a, b) =>
        stateCount(a.de) - stateCount(b.de) || a.de.length - b.de.length,
    );
    const plain = variants[0]!;
    return {
      key,
      group: plain.code.charAt(0),
      variants,
      score: score(plain, variants.length),
    };
  });
}

// ── Scoring ────────────────────────────────────────────────────────────────

/** Rough everyday-cooking relevance of each BLS group. */
const GROUP_WEIGHT: Record<string, number> = {
  G: 3, // vegetables
  K: 3, // potatoes, mushrooms
  E: 2, // eggs, pasta
  Q: 2, // fats, oils
  F: 2, // fruit
  C: 2, // cereals, flour, rice
  H: 2, // legumes, nuts, seeds
  M: 2, // milk, dairy, cheese
  R: 2, // spices, condiments
  T: 1, // fish
  U: 1, // meat
  V: 0, // poultry, game, offal
  S: -1, // sugar, sweets
  B: -1, // bread
  W: -2, // sausages
  N: -3, // drinks
  P: -3, // alcoholic drinks
  D: -4, // cakes, pastries
};

/**
 * Word stems of everyday ingredients, matched at the start of the German name.
 * A match is the strongest signal; extend it freely, it only orders the queue.
 */
export const EVERYDAY_STEMS = [
  // vegetables
  "aubergine",
  "blumenkohl",
  "bohne",
  "brokkoli",
  "champignon",
  "chicor",
  "chinakohl",
  "eisbergsalat",
  "erbse",
  "feldsalat",
  "fenchel",
  "frühlingszwiebel",
  "gemüsepaprika",
  "grünkohl",
  "gurke",
  "ingwer",
  "karotte",
  "kartoffel",
  "knoblauch",
  "kohlrabi",
  "kopfsalat",
  "kürbis",
  "lauch",
  "porree",
  "mais",
  "zuckermais",
  "mangold",
  "möhre",
  "pastinake",
  "peperoni",
  "chili",
  "radieschen",
  "rettich",
  "rosenkohl",
  "rote bete",
  "rote rübe",
  "rotkohl",
  "rucola",
  "schalotte",
  "sellerie",
  "spargel",
  "spinat",
  "speisezwiebel",
  "zwiebel",
  "spitzkohl",
  "süßkartoffel",
  "tomate",
  "weißkohl",
  "wirsing",
  "zucchini",
  "avocado",
  "oliv",
  "kichererbse",
  "linse",
  "pilz",
  "steinpilz",
  "pfifferling",
  // fruit
  "ananas",
  "apfel",
  "aprikose",
  "banane",
  "birne",
  "brombeere",
  "erdbeere",
  "heidelbeere",
  "himbeere",
  "johannisbeere",
  "kirsche",
  "kiwi",
  "limette",
  "mandarine",
  "mango",
  "melone",
  "nektarine",
  "orange",
  "pfirsich",
  "pflaume",
  "zwetschge",
  "rosine",
  "weintraube",
  "zitrone",
  "granatapfel",
  "dattel",
  // herbs, spices, condiments
  "basilikum",
  "dill",
  "koriander",
  "minze",
  "oregano",
  "petersilie",
  "rosmarin",
  "salbei",
  "schnittlauch",
  "thymian",
  "lorbeer",
  "majoran",
  "pfeffer",
  "paprika",
  "curry",
  "kreuzkümmel",
  "kümmel",
  "muskat",
  "zimt",
  "vanille",
  "nelke",
  "senf",
  "essig",
  "speisesalz",
  "salz",
  "honig",
  "zucker",
  "backpulver",
  "hefe",
  "sojasoße",
  "sojasauce",
  "ketchup",
  "tomatenmark",
  "brühe",
  "kakao",
  // staples
  "reis",
  "nudel",
  "teigwaren",
  "spaghetti",
  "mehl",
  "weizen",
  "dinkel",
  "hafer",
  "haferflocken",
  "grieß",
  "couscous",
  "bulgur",
  "quinoa",
  "polenta",
  "paniermehl",
  "semmelbrösel",
  "stärke",
  "speisestärke",
  // dairy, eggs, fats
  "vollmilch",
  "milch",
  "butter",
  "sahne",
  "schlagsahne",
  "sauerrahm",
  "schmand",
  "crème",
  "creme fraiche",
  "joghurt",
  "quark",
  "frischkäse",
  "mozzarella",
  "parmesan",
  "gouda",
  "emmentaler",
  "feta",
  "ricotta",
  "mascarpone",
  "hühnerei",
  "ei ",
  "olivenöl",
  "rapsöl",
  "sonnenblumenöl",
  "sesamöl",
  "margarine",
  // meat, fish
  "rind",
  "schwein",
  "hähnchen",
  "huhn",
  "pute",
  "truthahn",
  "lamm",
  "kalb",
  "speck",
  "schinken",
  "hackfleisch",
  "lachs",
  "thunfisch",
  "kabeljau",
  "garnele",
  "forelle",
  "seelachs",
  // nuts, seeds
  "mandel",
  "haselnuss",
  "walnuss",
  "cashew",
  "erdnuss",
  "pinienkern",
  "sesam",
  "sonnenblumenkern",
  "kürbiskern",
  "leinsamen",
  "chiasamen",
  "kokos",
  // other
  "tofu",
  "tempeh",
];

const PENALTIES: [RegExp, number][] = [
  [/angereichert|fortified/i, -4],
  [/laktosefrei|glutenfrei|eifrei/i, -1],
  [/säugling|kleinkind|diät|light|reduziert/i, -4],
  [/süßungsmittel|gesüßt|zubereitung/i, -3],
  [/nektar|smoothie|limonade|% vol/i, -4],
  [/saft(?!$)|saft\b/i, -2],
  [/innereien|leber|niere|herz|zunge|blut|lunge|magen|hirn/i, -3],
  [/kochpökel|pökel|geräuchert|räucher/i, -1],
  [/pulver|granulat/i, -1],
  [/instant|fertig|für gebäck|torten|füllung|tortenguss/i, -4],
  [/kleie|grütze|dunst|keim\b|ganzes korn|schrot|desodoriert|gehärtet/i, -3],
  [/\bmit\b/i, -2],
  [/\(/, -1],
];

/** Higher is more likely an everyday shopping ingredient. */
export function score(plain: DraftRow, variantCount = 1): number {
  const de = plain.de.toLowerCase();
  let s = GROUP_WEIGHT[plain.code.charAt(0)] ?? 0;
  if (EVERYDAY_STEMS.some((stem) => de.startsWith(stem))) s += 5;
  for (const [re, penalty] of PENALTIES) if (re.test(plain.de)) s += penalty;
  if (!plain.de.includes(",")) s += 1;
  // Even the plainest variant is frozen, canned, pickled…: a convenience product.
  if ((plain.de.match(STATE_RE) ?? []).some((w) => !/roh|frisch|reif/i.test(w)))
    s -= 2;
  if (plain.de.length > 40) s -= 1;
  // Foods BLS lists in several states (fresh, frozen, canned…) tend to be staples.
  s += Math.min(variantCount - 1, 2);
  return s;
}

/** Highest score first; ties keep BLS code order. */
export function rank(candidates: Candidate[]): Candidate[] {
  return [...candidates].sort(
    (a, b) =>
      b.score - a.score ||
      a.variants[0]!.code.localeCompare(b.variants[0]!.code),
  );
}

// ── Suggested names and units ──────────────────────────────────────────────

/** BLS names that have a plainer everyday word. */
const DE_RENAMES: [RegExp, string][] = [
  [/^Hühnerei Eigelb\b/, "Eigelb"],
  [/^Hühnerei Eiklar\b/, "Eiweiß"],
  [/^Speisezwiebel\b/, "Zwiebel"],
  [/^Gemüsepaprika\b/, "Paprika"],
  [/^Hühnerei\b/, "Ei"],
  [/^Speisesalz\b.*/, "Salz"],
  [/^Rind Hackfleisch\b/, "Rinderhackfleisch"],
  [/^Schwein Hackfleisch\b/, "Schweinehackfleisch"],
  [/^Weizen Mehl, Type (\d+)/, "Weizenmehl Type $1"],
  [/^Dinkel Mehl, Type (\d+)/, "Dinkelmehl Type $1"],
];

/** BLS writes compounds apart ("Hafer Flocken", "Rind Filet"); German joins them. */
const GRAIN_PARTS =
  /^(Weizen|Hafer|Dinkel|Roggen|Mais|Reis|Gerste|Hirse|Buchweizen) (Flocken|Mehl|Vollkornmehl|Grieß|Stärke|Kleie|Schrot|Vollkornschrot|Grütze|Keim)\b/;
const MEAT_PREFIX: Record<string, string> = {
  Rind: "Rinder",
  Schwein: "Schweine",
  Kalb: "Kalbs",
  Lamm: "Lamm",
  Hähnchen: "Hähnchen",
  Pute: "Puten",
  Ente: "Enten",
  Gans: "Gänse",
  Reh: "Reh",
  Hirsch: "Hirsch",
  Wildschwein: "Wildschwein",
};
const MEAT_PART = new RegExp(
  `^(${Object.keys(MEAT_PREFIX).join("|")}) (\\p{Lu}\\p{Ll}+)(?=$|[\\s,])`,
  "u",
);

export function joinCompounds(de: string): string {
  return de
    .replace(GRAIN_PARTS, (_m, a: string, b: string) => a + b.toLowerCase())
    .replace(
      MEAT_PART,
      (_m, a: string, b: string) => MEAT_PREFIX[a]! + b.toLowerCase(),
    );
}

const EN_RENAMES: [RegExp, string][] = [
  [/^Sweet pepper (red|green|yellow)\b/i, "$1 bell pepper"],
  [/^Chicken egg\b/i, "Egg"],
  [/^Potatoe\b/i, "Potato"],
  [/^Beef mince\b/i, "Ground beef"],
  [/^Pork mince\b/i, "Ground pork"],
];

const DE_NOISE = [
  /\s*\([^)]*\)/g, // parentheticals
  /,?\s*(mind\.|max\.|höchstens)?\s*\d+([,.]\d+)?\s*%\s*Fett( i\. ?Tr\.)?/gi, // fat content
  /,?\s*\b(roh|frisch|pasteurisiert|ultrahocherhitzt|reif)\b/gi,
];

const EN_NOISE = [
  /\s*\([^)]*\)/g,
  /,?\s*(min\.|max\.)?\s*\d+([,.]\d+)?\s*%\s*fat( in dry matter)?/gi,
  /,?\s*\b(raw|fresh|pasteuri[sz]ed|ripe|mature|UHT)\b/gi,
];

function tidy(
  name: string,
  noise: RegExp[],
  renames: [RegExp, string][],
): string {
  let s = name;
  for (const re of noise) s = s.replace(re, "");
  // "Karotte/Möhre" → "Karotte": the first of several synonyms.
  s = s.replace(/^([^/,]+)\/[^,]*/, "$1");
  s = s.replace(/\s{2,}/g, " ").replace(/^[\s,]+|[\s,]+$/g, "");
  for (const [re, to] of renames) s = s.replace(re, to);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function suggestNames(row: DraftRow): { de: string; en: string } {
  return {
    de: joinCompounds(tidy(row.de, DE_NOISE, DE_RENAMES)),
    en: tidy(row.en, EN_NOISE, EN_RENAMES),
  };
}

// Whole words only: "Apfel" is counted, "Apfelessig" is not.
const word = (stems: string) => new RegExp(`^(${stems})(?=$|[\\s,])`, "iu");
const COUNTED = word(
  "zwiebel|speisezwiebel|schalotte|tomate|gemüsepaprika|paprika|zitrone|limette|orange|apfel|birne|banane|gurke|zucchini|aubergine|avocado|mango|kiwi|pfirsich|nektarine|peperoni|pfefferschote|chili|hühnerei|ei|frühlingszwiebel|fenchel|fenchelblatt|kohlrabi|blumenkohl|brokkoli|kopfsalat|eisbergsalat|mangold|granatapfel|grapefruit",
);
const HERBS = word(
  "basilikum|dill|koriander|minze|petersilie|petersilienblatt|rosmarin|salbei|schnittlauch|thymian|majoran|oregano",
);
// At the end of a word ("Jodsalz", "Pfeffer schwarz"), so "Pfefferschote" is no spice.
const SPICE =
  /(salz|pfeffer|gewürz|curry|kümmel|muskat|zimt|nelke|kardamom|kurkuma|vanille|natron)(?=$|[\s,/])|pulver/iu;

export function suggestDefaultUnit(row: DraftRow): Unit | undefined {
  const de = row.de;
  if (SPICE.test(de) && /^[GR]/.test(row.code)) return "PINCH";
  if (word("knoblauch").test(de)) return "CLOVE";
  if (HERBS.test(de))
    return /getrocknet|gerebelt/i.test(de) ? "PINCH" : "BUNCH";
  if (COUNTED.test(de)) return "PIECE";
  if (/öl(?=$|[\s,/])/i.test(de) && row.code.startsWith("Q")) return "TBSP";
  if (/essig|soße|sauce/i.test(de)) return "ML";
  return row.unit;
}

/** The decision a candidate gets when the curator hasn't touched it yet. */
export function suggestion(c: Candidate, variant = 0): Decision {
  const row = c.variants[variant] ?? c.variants[0]!;
  const unit = suggestDefaultUnit(row);
  return {
    status: "suggested",
    blsCode: row.code,
    ...suggestNames(row),
    ...(unit ? { defaultUnit: unit } : {}),
  };
}

// ── Decisions and export ───────────────────────────────────────────────────

/** Pre-selects the best-scored undecided candidates as suggestions. Returns how many were added. */
export function autoSuggest(
  state: CurationState,
  ranked: Candidate[],
  target: number,
): number {
  const chosen = () =>
    Object.values(state.decisions).filter((d) => d.status !== "rejected")
      .length;
  let added = 0;
  for (const c of ranked) {
    if (chosen() >= target) break;
    if (state.decisions[c.key]) continue;
    const d = suggestion(c);
    // Two BLS rows can tidy to the same name ("Salz"): keep the better-ranked one.
    if (nameClashes(state, c.key, d).length > 0) continue;
    state.decisions[c.key] = d;
    added++;
  }
  return added;
}

/**
 * Imports an existing seed file as accepted decisions, so curated entries
 * (e.g. the fixture) are kept. Entries whose code isn't in the draft are
 * kept too, under their code.
 */
export function importSeed(
  state: CurationState,
  entries: SeedEntry[],
  candidates: Candidate[],
): void {
  const keyOf = new Map<string, string>();
  for (const c of candidates)
    for (const v of c.variants) keyOf.set(v.code, c.key);
  for (const e of entries) {
    const key = keyOf.get(e.blsCode) ?? `code:${e.blsCode}`;
    if (state.decisions[key]?.status === "accepted") continue;
    state.decisions[key] = {
      status: "accepted",
      blsCode: e.blsCode,
      de: e.de,
      en: e.en,
      ...(e.defaultUnit ? { defaultUnit: e.defaultUnit } : {}),
    };
  }
}

/** Accepted (and, if asked, still-suggested) decisions as a validated seed file. */
export function exportSeed(
  state: CurationState,
  includeSuggested = false,
): SeedEntry[] {
  const entries = Object.values(state.decisions)
    .filter(
      (d) =>
        d.status === "accepted" ||
        (includeSuggested && d.status === "suggested"),
    )
    .map((d) => ({
      blsCode: d.blsCode,
      de: d.de,
      en: d.en,
      ...(d.defaultUnit ? { defaultUnit: d.defaultUnit } : {}),
    }))
    .sort((a, b) => a.de.localeCompare(b.de, "de"));
  // Throws with every problem listed: duplicate codes or names, bad units.
  return validateSeedEntries(entries);
}

/** Names already taken by another chosen decision, for an early warning while editing. */
export function nameClashes(
  state: CurationState,
  key: string,
  d: Decision,
): string[] {
  const clashes: string[] = [];
  for (const [k, other] of Object.entries(state.decisions)) {
    if (k === key || other.status === "rejected") continue;
    if (other.de.toLowerCase() === d.de.toLowerCase())
      clashes.push(`de "${d.de}" (${other.blsCode})`);
    if (other.en.toLowerCase() === d.en.toLowerCase())
      clashes.push(`en "${d.en}" (${other.blsCode})`);
    if (other.blsCode === d.blsCode) clashes.push(`code ${d.blsCode}`);
  }
  return clashes;
}

/**
 * Best search hit: a name starting with the term, then a word starting with
 * it, then any substring ("lauch" finds Porree/Lauch before Knoblauch).
 * Ties keep rank order.
 */
export function findCandidate(
  candidates: Candidate[],
  term: string,
  exceptKey?: string,
): Candidate | undefined {
  const t = term.trim().toLowerCase();
  if (!t) return undefined;
  const quality = (name: string): number => {
    const n = name.toLowerCase();
    if (n.startsWith(t)) return 0;
    if (n.split(/[\s/,(-]+/).some((w) => w.startsWith(t))) return 1;
    return n.includes(t) ? 2 : 3;
  };
  let best: Candidate | undefined;
  let bestQuality = 3;
  for (const c of candidates) {
    if (c.key === exceptKey) continue;
    const q = Math.min(
      ...c.variants.flatMap((v) => [quality(v.de), quality(v.en)]),
    );
    if (q < bestQuality) {
      best = c;
      bestQuality = q;
      if (q === 0) break;
    }
  }
  return best;
}
