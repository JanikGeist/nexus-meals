import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { storedExcerpt } from "./recipes.service";

/** Recipes read per pass. */
const BATCH_SIZE = 100;

/**
 * Fills the stored excerpt of recipes saved before the column existed. Runs
 * in the background after startup and only touches rows that have a
 * description but no excerpt yet, so after the first start it reads nothing.
 * A recipe saved meanwhile gets its excerpt from the save itself.
 */
@Injectable()
export class ExcerptBackfillService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ExcerptBackfillService.name);

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap(): void {
    void this.run().catch((err: unknown) => {
      this.logger.warn(`Recipe excerpt backfill failed: ${String(err)}`);
    });
  }

  /** Returns how many recipes got an excerpt. */
  async run(): Promise<number> {
    let filled = 0;
    for (;;) {
      const rows = await this.prisma.recipe.findMany({
        where: {
          excerpt: null,
          AND: [
            { descriptionMd: { not: null } },
            { descriptionMd: { not: "" } },
          ],
        },
        select: { id: true, descriptionMd: true },
        orderBy: { id: "asc" },
        take: BATCH_SIZE,
      });
      for (const row of rows) {
        // Only while still empty: a save in between has written the right one.
        await this.prisma.recipe.updateMany({
          where: { id: row.id, excerpt: null },
          data: { excerpt: storedExcerpt(row.descriptionMd ?? null) },
        });
      }
      filled += rows.length;
      if (rows.length < BATCH_SIZE) break;
    }
    if (filled > 0)
      this.logger.log(`Stored the excerpt of ${filled} recipe(s)`);
    return filled;
  }
}
