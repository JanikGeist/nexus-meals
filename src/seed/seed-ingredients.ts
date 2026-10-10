import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { seedIngredients, validateSeedEntries } from "./ingredient-seed";

/**
 * Seeds the global ingredient catalog from the BLS mapping file. Runs in the
 * deploy's one-off container after `prisma migrate deploy`, before the app starts:
 * `node dist/src/seed/seed-ingredients.js [path]`. A broken mapping file
 * fails the start, so it can't silently ship an empty catalog.
 */
async function main(): Promise<void> {
  const file = resolve(process.argv[2] ?? "seed/ingredients.bls.json");
  const entries = validateSeedEntries(JSON.parse(readFileSync(file, "utf8")));
  const prisma = new PrismaClient();
  try {
    await seedIngredients(prisma, entries);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
