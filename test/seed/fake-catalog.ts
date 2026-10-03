import { Prisma, type PrismaClient } from "@prisma/client";

interface Row {
  id: string;
  ownerUserId: string | null;
  defaultUnit: string | null;
  source: string | null;
  sourceCode: string | null;
  sourceVersion: string | null;
}
interface NameRow {
  ingredientId: string;
  scopeKey: string;
  locale: string;
  name: string;
  nameNormalized: string;
}
interface CreateData extends Omit<Row, "id"> {
  names: { create: Omit<NameRow, "ingredientId">[] };
}

function uniqueViolation(target: string): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
    code: "P2002",
    clientVersion: "test",
    meta: { target },
  });
}

/**
 * Just enough of the Prisma client for the seed, backed by arrays. It enforces
 * the same unique keys as the migration — (source, source_code) and
 * (scope_key, locale, name_normalized) with exact matching on the normalised
 * name, like the binary collation.
 */
export class FakeCatalog {
  readonly ingredients: Row[] = [];
  readonly names: NameRow[] = [];
  readonly updates: unknown[] = [];
  /** Runs before each create through the client, e.g. to simulate a concurrent writer. */
  beforeCreate?: () => void;

  client(): PrismaClient {
    return {
      ingredient: {
        findMany: async ({
          where,
        }: {
          where: { source: string; sourceCode: { in: string[] } };
        }) =>
          this.ingredients
            .filter(
              (i) =>
                i.source === where.source &&
                where.sourceCode.in.includes(i.sourceCode ?? ""),
            )
            .map((i) => ({ sourceCode: i.sourceCode })),
        create: async ({ data }: { data: CreateData }) => {
          this.beforeCreate?.();
          return this.create(data);
        },
        update: async (args: unknown) => this.updates.push(args),
        updateMany: async (args: unknown) => this.updates.push(args),
        upsert: async (args: unknown) => this.updates.push(args),
      },
      ingredientName: {
        findMany: async ({
          where,
        }: {
          where: { scopeKey: string; nameNormalized: { in: string[] } };
        }) =>
          this.names.filter(
            (n) =>
              n.scopeKey === where.scopeKey &&
              where.nameNormalized.in.includes(n.nameNormalized),
          ),
      },
    } as unknown as PrismaClient;
  }

  /** Adds a row directly, e.g. one an admin created or renamed. */
  insert(row: Omit<Row, "id">, names: Omit<NameRow, "ingredientId">[]): void {
    this.create({ ...row, names: { create: names } });
  }

  private create(data: CreateData): Row {
    const { names, ...fields } = data;
    if (
      fields.source !== null &&
      this.ingredients.some(
        (i) => i.source === fields.source && i.sourceCode === fields.sourceCode,
      )
    ) {
      throw uniqueViolation("ingredients_source_source_code_key");
    }
    for (const n of names.create) {
      if (
        this.names.some(
          (e) =>
            e.scopeKey === n.scopeKey &&
            e.locale === n.locale &&
            e.nameNormalized === n.nameNormalized,
        )
      ) {
        throw uniqueViolation(
          "ingredient_names_scope_key_locale_name_normalized_key",
        );
      }
    }
    const row = { id: `ing-${this.ingredients.length + 1}`, ...fields };
    this.ingredients.push(row);
    for (const n of names.create)
      this.names.push({ ...n, ingredientId: row.id });
    return row;
  }
}
