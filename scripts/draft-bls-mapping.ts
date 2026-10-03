/**
 * Dev-only: drafts a candidate list for the curated ingredient mapping from
 * the BLS 4.0 workbook, which is not committed (download it from blsdb.de).
 *
 *   npm run bls:draft -- <path/to/BLS_4_0_Daten_2025_DE.xlsx> [out.csv]
 *
 * Writes seed/bls-draft.csv by default. Reads the first worksheet that has
 * the columns "BLS Code", "Lebensmittelbezeichnung" and "Food name", so the
 * code-mapping workbook works too.
 */
import { writeFileSync } from "node:fs";
import { Workbook } from "exceljs";
import { findColumns, toDraftCsv, type BlsRow } from "./bls-draft";

async function main(): Promise<void> {
  const [input, output = "seed/bls-draft.csv"] = process.argv.slice(2);
  if (!input) {
    throw new Error("usage: npm run bls:draft -- <BLS xlsx> [out.csv]");
  }
  const workbook = new Workbook();
  await workbook.xlsx.readFile(input);

  for (const sheet of workbook.worksheets) {
    for (let headerRow = 1; headerRow <= 5; headerRow++) {
      const columns = findColumns(sheet.getRow(headerRow).values as unknown[]);
      if (!columns) continue;
      const rows: BlsRow[] = [];
      sheet.eachRow((row, n) => {
        if (n <= headerRow) return;
        const v = row.values as unknown[];
        const code = String(v[columns.code] ?? "").trim();
        if (code) {
          rows.push({
            code,
            de: String(v[columns.de] ?? "").trim(),
            en: String(v[columns.en] ?? "").trim(),
          });
        }
      });
      const csv = toDraftCsv(rows);
      writeFileSync(output, csv);
      console.log(
        `bls-draft: ${csv.split("\n").length - 2} of ${rows.length} rows from "${sheet.name}" → ${output}`,
      );
      return;
    }
  }
  throw new Error(
    "bls-draft: no worksheet with BLS Code / Lebensmittelbezeichnung / Food name columns",
  );
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
