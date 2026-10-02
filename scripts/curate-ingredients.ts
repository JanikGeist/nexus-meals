/**
 * Dev-only: curate the global ingredient catalog from the BLS draft.
 *
 *   npm run bls:draft -- <BLS xlsx>     # once: writes seed/bls-draft.csv
 *   npm run curate -- --auto 300        # pre-select the 300 most likely as suggestions
 *   npm run curate                      # review them one key at a time
 *   npm run curate -- --export          # write seed/ingredients.bls.json
 *
 * Other options: --accept-suggested (accept every open suggestion and
 * export), --list [N] (next N undecided candidates), --stats,
 * --draft <csv>, --state <json>. Decisions are saved after every key in the
 * state file (seed/curation.json), so a session can stop and resume anytime.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { emitKeypressEvents } from "node:readline";
import { createInterface } from "node:readline/promises";
import { UNIT_CODES, isUnitCode } from "../src/units/units";
import {
  autoSuggest,
  emptyState,
  exportSeed,
  findCandidate,
  foldVariants,
  importSeed,
  nameClashes,
  parseDraftCsv,
  rank,
  suggestion,
  type Candidate,
  type CurationState,
  type Decision,
} from "./curation";

const SEED_FILE = "seed/ingredients.bls.json";
const TARGET = 300;

const GROUPS: Record<string, string> = {
  B: "bread",
  C: "cereals",
  D: "cakes",
  E: "eggs, pasta",
  F: "fruit",
  G: "vegetables",
  H: "legumes, nuts",
  K: "potatoes, mushrooms",
  M: "dairy",
  N: "drinks",
  P: "alcohol",
  Q: "fats, oils",
  R: "spices, condiments",
  S: "sweets",
  T: "fish",
  U: "meat",
  V: "poultry, game, offal",
  W: "sausages",
};

// ── Arguments and files ──────────────────────────────────────────────────

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(name);
  return i < 0
    ? undefined
    : args[i + 1] && !args[i + 1]!.startsWith("--")
      ? args[i + 1]
      : "";
};
const draftFile = opt("--draft") || "seed/bls-draft.csv";
const stateFile = opt("--state") || "seed/curation.json";

if (!existsSync(draftFile)) {
  console.error(
    `${draftFile} not found. Create it first: npm run bls:draft -- <BLS xlsx>`,
  );
  process.exit(1);
}
const candidates = rank(
  foldVariants(parseDraftCsv(readFileSync(draftFile, "utf8"))),
);
const byKey = new Map(candidates.map((c) => [c.key, c]));

function loadState(): CurationState {
  if (existsSync(stateFile))
    return JSON.parse(readFileSync(stateFile, "utf8")) as CurationState;
  const state = emptyState();
  // First run: what's already in the seed file counts as accepted.
  if (existsSync(SEED_FILE)) {
    importSeed(state, JSON.parse(readFileSync(SEED_FILE, "utf8")), candidates);
  }
  return state;
}

const state = loadState();

function save() {
  writeFileSync(`${stateFile}.tmp`, JSON.stringify(state, null, 2) + "\n");
  renameSync(`${stateFile}.tmp`, stateFile);
}

function counts() {
  const all = Object.values(state.decisions);
  return {
    accepted: all.filter((d) => d.status === "accepted").length,
    suggested: all.filter((d) => d.status === "suggested").length,
    rejected: all.filter((d) => d.status === "rejected").length,
  };
}

function exportFile(): boolean {
  try {
    const entries = exportSeed(state);
    // One entry per line, like the fixture: easy to review in a diff.
    writeFileSync(
      SEED_FILE,
      `[\n${entries.map((e) => `  ${JSON.stringify(e).replace(/,"/g, ', "').replace(/":/g, '": ').replace(/^\{/, "{ ").replace(/\}$/, " }")}`).join(",\n")}\n]\n`,
    );
    console.log(
      `Wrote ${entries.length} accepted ingredients to ${SEED_FILE}.`,
    );
    return true;
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    return false;
  }
}

// ── Non-interactive commands ─────────────────────────────────────────────

const fmt = (d: Decision) =>
  `${d.de} / ${d.en}${d.defaultUnit ? ` [${d.defaultUnit}]` : ""}`;

if (args.includes("--stats")) {
  const c = counts();
  console.log(
    `${candidates.length} candidates · ${c.accepted} accepted · ${c.suggested} suggested · ${c.rejected} rejected`,
  );
  process.exit(0);
}

if (args.includes("--auto")) {
  const target = Number(opt("--auto")) || TARGET;
  const added = autoSuggest(state, candidates, target);
  save();
  console.log(
    `Added ${added} suggestions (${counts().accepted + counts().suggested} chosen). Review them with: npm run curate`,
  );
  process.exit(0);
}

if (args.includes("--list")) {
  const n = Number(opt("--list")) || 40;
  for (const c of candidates
    .filter((c) => !state.decisions[c.key])
    .slice(0, n)) {
    console.log(
      `${String(c.score).padStart(3)}  ${c.variants[0]!.code}  ${c.variants[0]!.de}  →  ${fmt(suggestion(c))}`,
    );
  }
  process.exit(0);
}

if (args.includes("--accept-suggested")) {
  let n = 0;
  for (const d of Object.values(state.decisions)) {
    if (d.status === "suggested") {
      d.status = "accepted";
      n++;
    }
  }
  save();
  console.log(`Accepted ${n} suggestions.`);
  process.exit(exportFile() ? 0 : 1);
}

if (args.includes("--export")) process.exit(exportFile() ? 0 : 1);

// ── Interactive review ───────────────────────────────────────────────────

/** Suggestions to confirm first (best first), then everything still undecided. */
function queue(): Candidate[] {
  const suggested = candidates.filter(
    (c) => state.decisions[c.key]?.status === "suggested",
  );
  const open = candidates.filter((c) => !state.decisions[c.key]);
  return [...suggested, ...open];
}

const history: { key: string; before: Decision | undefined }[] = [];

function decide(key: string, d: Decision) {
  history.push({ key, before: state.decisions[key] });
  state.decisions[key] = d;
  save();
}

const bold = (s: string) => `\x1b[1m${s}\x1b[0m`;
const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const green = (s: string) => `\x1b[32m${s}\x1b[0m`;
const yellow = (s: string) => `\x1b[33m${s}\x1b[0m`;

function render(
  c: Candidate,
  draft: Decision,
  variant: number,
  message: string,
) {
  const { accepted, suggested, rejected } = counts();
  const position = candidates.indexOf(c) + 1;
  const status = state.decisions[c.key]?.status ?? "new";
  const row = c.variants[variant]!;
  const lines = [
    `${bold(`${accepted} accepted`)} · ${suggested} suggested · ${rejected} rejected · target ~${TARGET}`,
    dim(
      `rank ${position}/${candidates.length} · score ${c.score} · ${row.code.charAt(0)} ${GROUPS[row.code.charAt(0)] ?? ""} · ${status}`,
    ),
    "",
    `  BLS  ${bold(row.de)}  ${dim("/")}  ${row.en}  ${dim(row.code)}`,
  ];
  if (c.variants.length > 1) {
    lines.push(
      "  " +
        c.variants
          .slice(0, 9)
          .map((v, i) =>
            i === variant
              ? green(`[${i + 1}] ${v.de}`)
              : dim(`[${i + 1}] ${v.de}`),
          )
          .join("  "),
    );
  }
  lines.push(
    "",
    `  →  ${bold(draft.de)}  /  ${bold(draft.en)}   unit: ${bold(draft.defaultUnit ?? "–")}`,
    "",
    message ? yellow(`  ${message}`) : "",
    dim(
      "  y/⏎ accept · n reject · s skip · d German · e English · u unit · 1-9 variant · / search · b back · w write file · q quit",
    ),
  );
  console.clear();
  console.log(lines.join("\n"));
}

async function ask(question: string, prefill = ""): Promise<string> {
  process.stdin.setRawMode(false);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = rl.question(question);
  rl.write(prefill);
  const result = (await answer).trim();
  rl.close();
  // Closing the interface pauses stdin; key presses must keep flowing.
  process.stdin.setRawMode(true);
  process.stdin.resume();
  return result;
}

function nextKey(): Promise<{
  name?: string;
  sequence?: string;
  ctrl?: boolean;
}> {
  return new Promise((resolve) =>
    process.stdin.once("keypress", (_s, key) => resolve(key ?? {})),
  );
}

async function review(): Promise<void> {
  emitKeypressEvents(process.stdin);
  process.stdin.setRawMode(true);
  let forced: Candidate | undefined; // shown next (search hit, back)
  const skipped = new Set<string>();

  for (;;) {
    const c = forced ?? queue().find((x) => !skipped.has(x.key));
    forced = undefined;
    if (!c) {
      console.log("Nothing left to review.");
      return;
    }
    const existing = state.decisions[c.key];
    let variant = Math.max(
      0,
      c.variants.findIndex((v) => v.code === existing?.blsCode),
    );
    let draft: Decision =
      existing && existing.status !== "rejected"
        ? { ...existing }
        : suggestion(c, variant);
    let message = "";

    for (;;) {
      render(c, draft, variant, message);
      message = "";
      const key = await nextKey();
      const k = key.name ?? key.sequence ?? "";
      if ((key.ctrl && k === "c") || k === "q") return;
      if (k === "y" || k === "return") {
        const accepted: Decision = { ...draft, status: "accepted" };
        const clashes = nameClashes(state, c.key, accepted);
        if (clashes.length) {
          message = `Already used: ${clashes.join(", ")}. Edit the name (d/e) or reject.`;
          continue;
        }
        decide(c.key, accepted);
        break;
      }
      if (k === "n") {
        decide(c.key, { ...draft, status: "rejected" });
        break;
      }
      if (k === "s") {
        skipped.add(c.key);
        break;
      }
      if (/^[1-9]$/.test(k) && Number(k) <= c.variants.length) {
        variant = Number(k) - 1;
        const fresh = suggestion(c, variant);
        draft = { ...draft, blsCode: fresh.blsCode };
        message = `Using ${fresh.blsCode}. Names kept; press r to reset them to this variant.`;
        continue;
      }
      if (k === "r") {
        draft = suggestion(c, variant);
        continue;
      }
      if (k === "d")
        draft = {
          ...draft,
          de: (await ask("  German name: ", draft.de)) || draft.de,
        };
      if (k === "e")
        draft = {
          ...draft,
          en: (await ask("  English name: ", draft.en)) || draft.en,
        };
      if (k === "u") {
        const u = (
          await ask(
            `  Unit (${UNIT_CODES.join(" ")}, empty = none): `,
            draft.defaultUnit ?? "",
          )
        ).toUpperCase();
        if (u === "") {
          const { defaultUnit: _drop, ...rest } = draft;
          void _drop;
          draft = rest;
        } else if (isUnitCode(u)) draft = { ...draft, defaultUnit: u };
        else message = `${u} is not a unit code.`;
      }
      if (k === "b") {
        const last = history.pop();
        if (!last) {
          message = "Nothing to undo in this session.";
          continue;
        }
        if (last.before) state.decisions[last.key] = last.before;
        else delete state.decisions[last.key];
        save();
        forced = byKey.get(last.key);
        break;
      }
      if (k === "/") {
        const term = (
          await ask("  Search (German or English): ")
        ).toLowerCase();
        const hit = findCandidate(candidates, term, c.key);
        if (hit) {
          forced = hit;
          skipped.add(c.key);
          break;
        }
        message = term ? `No candidate matches "${term}".` : "";
      }
      if (k === "w")
        message = exportFile()
          ? `Wrote ${SEED_FILE}.`
          : "Not written: see the problems above.";
    }
  }
}

review()
  .catch((err: unknown) => console.error(err))
  .finally(() => {
    process.stdin.setRawMode?.(false);
    save();
    const { accepted, suggested } = counts();
    console.log(
      `\nSaved to ${stateFile}: ${accepted} accepted, ${suggested} suggestions still to review.`,
    );
    if (accepted > 0) exportFile();
    process.exit(0);
  });
