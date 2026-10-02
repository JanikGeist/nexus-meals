import type { PrismaClient } from "@prisma/client";
import { isUniqueViolation } from "../common/prisma-errors";
import {
  GLOBAL_LOCALES,
  GLOBAL_SCOPE,
  NAME_MAX_LENGTH,
  cleanName,
  normalizeName,
  type GlobalLocale,
} from "../ingredients/ingredient-names";
import { isUnitCode, type Unit } from "../units/units";

export const BLS_SOURCE = "BLS";
export const BLS_VERSION = "4.0";

/** One entry of seed/ingredients.bls.json. */
export interface SeedEntry {
  blsCode: string;
  de: string;
  en: string;
  defaultUnit?: Unit;
}

export interface SeedResult {
  inserted: number;
  /** Not inserted because a global ingredient already has one of its names. */
  skipped: number;
  /** Already in the database (matched by BLS code); left untouched. */
  present: number;
}

/** A BLS 4.0 code: group letter, then six letters or digits (e.g. G480100, M3A4300). */
const BLS_CODE = /^[A-Z][0-9A-Z]{6}$/;

/**
 * Checks the mapping file: well-formed entries, unique codes and unique names
 * per locale. Reports every problem at once, so a curator fixes the file in
 * one pass.
 */
export function validateSeedEntries(json: unknown): SeedEntry[] {
  if (!Array.isArray(json)) {
    throw new Error("seed: the mapping file must be a JSON array");
  }
  const problems: string[] = [];
  const entries: SeedEntry[] = [];
  const codes = new Set<string>();
  const names: Record<GlobalLocale, Set<string>> = {
    de: new Set(),
    en: new Set(),
  };

  json.forEach((raw: unknown, i) => {
    const at = `entry ${i}`;
    if (typeof raw !== "object" || raw === null) {
      problems.push(`${at}: not an object`);
      return;
    }
    const e = raw as Record<string, unknown>;
    const blsCode = e["blsCode"];
    if (typeof blsCode !== "string" || !BLS_CODE.test(blsCode)) {
      problems.push(
        `${at}: blsCode ${JSON.stringify(blsCode)} is not a BLS code`,
      );
      return;
    }
    const where = `${at} (${blsCode})`;
    if (codes.has(blsCode)) problems.push(`${where}: duplicate blsCode`);
    codes.add(blsCode);

    const entry: SeedEntry = { blsCode, de: "", en: "" };
    for (const locale of GLOBAL_LOCALES) {
      const name = e[locale];
      if (typeof name !== "string" || cleanName(name) === "") {
        problems.push(`${where}: missing ${locale} name`);
        continue;
      }
      const cleaned = cleanName(name);
      if (cleaned.length > NAME_MAX_LENGTH) {
        problems.push(
          `${where}: ${locale} name longer than ${NAME_MAX_LENGTH}`,
        );
      }
      const key = normalizeName(cleaned);
      if (names[locale].has(key)) {
        problems.push(`${where}: duplicate ${locale} name "${cleaned}"`);
      }
      names[locale].add(key);
      entry[locale] = cleaned;
    }

    const unit = e["defaultUnit"];
    if (unit !== undefined && unit !== null) {
      if (isUnitCode(unit)) entry.defaultUnit = unit;
      else
        problems.push(
          `${where}: defaultUnit ${JSON.stringify(unit)} is not a unit code`,
        );
    }
    entries.push(entry);
  });

  if (problems.length > 0) {
    throw new Error(`seed: invalid mapping file:\n  ${problems.join("\n  ")}`);
  }
  return entries;
}

/**
 * Inserts the entries that are not in the database yet, matched by BLS code.
 * Insert-only: an existing ingredient is never updated or deleted, so admin
 * edits win. An entry whose name is already taken by another global
 * ingredient (e.g. one an admin created) is skipped and logged.
 */
export async function seedIngredients(
  prisma: PrismaClient,
  entries: SeedEntry[],
  log: (line: string) => void = console.log,
): Promise<SeedResult> {
  const existing = await prisma.ingredient.findMany({
    where: {
      source: BLS_SOURCE,
      sourceCode: { in: entries.map((e) => e.blsCode) },
    },
    select: { sourceCode: true },
  });
  const present = new Set(existing.map((i) => i.sourceCode));
  const missing = entries.filter((e) => !present.has(e.blsCode));

  const taken = await prisma.ingredientName.findMany({
    where: {
      scopeKey: GLOBAL_SCOPE,
      nameNormalized: {
        in: missing.flatMap((e) =>
          GLOBAL_LOCALES.map((l) => normalizeName(e[l])),
        ),
      },
    },
    select: { locale: true, nameNormalized: true },
  });
  const takenKeys = new Set(
    taken.map((n) => `${n.locale}:${n.nameNormalized}`),
  );

  const result: SeedResult = { inserted: 0, skipped: 0, present: present.size };
  for (const entry of missing) {
    const collisions = GLOBAL_LOCALES.filter((l) =>
      takenKeys.has(`${l}:${normalizeName(entry[l])}`),
    );
    if (collisions.length > 0) {
      result.skipped++;
      log(
        `seed: skipped ${entry.blsCode}: name already used by a global ingredient (${collisions
          .map((l) => `${l} "${entry[l]}"`)
          .join(", ")})`,
      );
      continue;
    }
    try {
      await prisma.ingredient.create({
        data: {
          ownerUserId: null,
          defaultUnit: entry.defaultUnit ?? null,
          source: BLS_SOURCE,
          sourceCode: entry.blsCode,
          sourceVersion: BLS_VERSION,
          names: {
            create: GLOBAL_LOCALES.map((locale) => ({
              scopeKey: GLOBAL_SCOPE,
              locale,
              name: entry[locale],
              nameNormalized: normalizeName(entry[locale]),
            })),
          },
        },
      });
      result.inserted++;
    } catch (err) {
      // Another writer got there between our read and this insert.
      if (!isUniqueViolation(err)) throw err;
      result.skipped++;
      log(
        `seed: skipped ${entry.blsCode}: unique constraint ${String(err.meta?.["target"] ?? "")}`,
      );
    }
  }

  log(
    `seed: inserted ${result.inserted}, skipped ${result.skipped}, already present ${result.present}`,
  );
  return result;
}
