import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ProblemException, problemType } from "@janikgeist/nexus-http";
import { Prisma } from "@prisma/client";
import { isValidIsoWeek } from "../common/iso-week";
import { cleanName, normalizeName } from "../ingredients/ingredient-names";
import { isDeadlock } from "../common/prisma-errors";
import { PrismaService } from "../prisma/prisma.service";
import { isUnitCode } from "../units/units";
import type {
  AddFromPlanDto,
  AddFromPlanResult,
  PlanCandidates,
  PlanCandidatesQueryDto,
} from "./dto/plan-shopping.dto";
import { ITEM_TEXT_MAX_LENGTH } from "./dto/shopping.dto";
import { ensureList, ListBatch, loadLineStates, lockList } from "./store";

type Tx = Prisma.TransactionClient;

const DEADLOCK_RETRIES = 2;
/** Recipe lines plus one-off groups one add-from-plan may merge (TKT-128). */
export const MAX_CONTRIBUTIONS = 2_000;
// A full week is a few batched statements; this is headroom on a busy VPS.
const TRANSACTION_TIMEOUT_MS = 15_000;
const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** "Mon, Wed" for days 1 and 3, in week order. */
export function dayLabels(days: number[]): string {
  return [...new Set(days)]
    .sort((a, b) => a - b)
    .map((d) => DAY_SHORT[d - 1])
    .join(", ");
}

/**
 * Turns planned meals into shopping list lines on demand: the recipes in
 * the chosen days with their planned portions (candidates), then the chosen
 * portions per recipe, scaled from the recipe's base portions and merged into
 * the list (merge.ts). One-offs become custom lines, one per name with a
 * count. Nothing remembers what was added: adding again adds again.
 */
@Injectable()
export class PlanShoppingService {
  constructor(private readonly prisma: PrismaService) {}

  async candidates(
    ownerUserId: string,
    query: PlanCandidatesQueryDto,
  ): Promise<PlanCandidates> {
    if (!isValidIsoWeek(query.isoYear, query.isoWeek)) {
      throw new BadRequestException(
        `${query.isoYear}-W${query.isoWeek} is not an ISO week`,
      );
    }
    const entries = await this.prisma.planEntry.findMany({
      where: {
        day: { in: query.days },
        weekSlot: {
          week: {
            ownerUserId,
            isoYear: query.isoYear,
            isoWeek: query.isoWeek,
          },
        },
      },
      orderBy: [{ day: "asc" }, { position: "asc" }],
      select: {
        id: true,
        day: true,
        portions: true,
        oneOffName: true,
        recipe: { select: { id: true, title: true, basePortions: true } },
      },
    });
    const byRecipe = new Map<
      string,
      PlanCandidates["recipes"][number] & { dayList: number[] }
    >();
    const byName = new Map<
      string,
      PlanCandidates["oneOffs"][number] & { dayList: number[] }
    >();
    for (const e of entries) {
      if (!e.recipe) {
        const name = cleanName(e.oneOffName ?? "");
        const key = normalizeName(name);
        const o = byName.get(key) ?? {
          name,
          count: 0,
          entryIds: [],
          days: "",
          dayList: [],
        };
        o.count++;
        o.entryIds.push(e.id);
        o.dayList.push(e.day);
        byName.set(key, o);
        continue;
      }
      const c = byRecipe.get(e.recipe.id) ?? {
        recipeId: e.recipe.id,
        title: e.recipe.title,
        basePortions: e.recipe.basePortions,
        plannedPortions: 0,
        entryIds: [],
        days: "",
        dayList: [],
      };
      c.plannedPortions += e.portions ?? 0;
      c.entryIds.push(e.id);
      c.dayList.push(e.day);
      byRecipe.set(e.recipe.id, c);
    }
    const recipes = [...byRecipe.values()]
      .map(({ dayList, ...c }) => ({ ...c, days: dayLabels(dayList) }))
      .sort((a, b) => a.title.localeCompare(b.title));
    const oneOffs = [...byName.values()]
      .map(({ dayList, ...o }) => ({ ...o, days: dayLabels(dayList) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { recipes, oneOffs };
  }

  async addFromPlan(
    ownerUserId: string,
    dto: AddFromPlanDto,
  ): Promise<AddFromPlanResult> {
    const entries = await this.prisma.planEntry.findMany({
      where: {
        id: { in: dto.entryIds },
        weekSlot: { week: { ownerUserId } },
      },
      // Day order, like the candidates: a one-off group takes the name of
      // its first planned entry in both places.
      orderBy: [{ day: "asc" }, { position: "asc" }],
      select: {
        id: true,
        day: true,
        oneOffName: true,
        recipe: {
          select: {
            id: true,
            title: true,
            basePortions: true,
            lines: {
              orderBy: { position: "asc" },
              select: { ingredientId: true, amount: true, unit: true },
            },
          },
        },
      },
    });
    // A missing id and someone else's entry get the same answer.
    if (entries.length !== dto.entryIds.length) {
      throw new NotFoundException("Plan entry not found");
    }
    const portions = new Map(dto.portions.map((p) => [p.recipeId, p.portions]));
    if (portions.size !== dto.portions.length) {
      throw new BadRequestException("Each recipe may appear once in portions");
    }
    const recipes = new Map(
      entries.flatMap((e) =>
        e.recipe ? [[e.recipe.id, e.recipe] as const] : [],
      ),
    );
    // One-offs with the same name become one custom line ("Apple (2×)").
    const oneOffs = new Map<string, { name: string; days: number[] }>();
    for (const e of entries) {
      if (e.recipe) continue;
      const name = cleanName(e.oneOffName ?? "");
      const key = normalizeName(name);
      const o = oneOffs.get(key) ?? { name, days: [] };
      o.days.push(e.day);
      oneOffs.set(key, o);
    }
    for (const id of recipes.keys()) {
      if (!portions.has(id)) {
        throw new BadRequestException(`No portions for recipe ${id}`);
      }
    }
    for (const id of portions.keys()) {
      if (!recipes.has(id)) {
        throw new BadRequestException(`Recipe ${id} is not among the entries`);
      }
    }

    let contributions = oneOffs.size;
    for (const recipe of recipes.values()) {
      if (portions.get(recipe.id) !== 0) contributions += recipe.lines.length;
    }
    if (contributions > MAX_CONTRIBUTIONS) {
      throw new ProblemException({
        status: 400,
        type: problemType("shopping-batch-limit"),
        title: "Too many items at once",
        detail: `At most ${MAX_CONTRIBUTIONS} ingredient lines per request; add fewer plan entries at a time`,
      });
    }

    const listId = await ensureList(this.prisma, ownerUserId);
    return this.write(async (tx) => {
      await lockList(tx, listId);
      const batch = new ListBatch(listId, await loadLineStates(tx, listId));
      let linesAdded = 0;
      let linesMerged = 0;
      for (const recipe of recipes.values()) {
        const count = portions.get(recipe.id)!;
        if (count === 0) continue;
        const days = dayLabels(
          entries.filter((e) => e.recipe?.id === recipe.id).map((e) => e.day),
        );
        const factor = new Prisma.Decimal(count).div(recipe.basePortions);
        for (const line of recipe.lines) {
          const unit = line.unit && isUnitCode(line.unit) ? line.unit : null;
          // Exact enough for the DECIMAL(14,3) column; display rounds later.
          const amount =
            line.amount && unit
              ? line.amount.mul(factor).toDecimalPlaces(3)
              : null;
          const { created } = batch.add(
            { ingredientId: line.ingredientId, amount, unit },
            {
              kind: "PLAN",
              recipeTitle: recipe.title.slice(0, 200),
              portions: count,
              days,
              quantity: amount,
              unit: amount ? unit : null,
            },
          );
          if (created) linesAdded++;
          else linesMerged++;
        }
      }
      for (const o of oneOffs.values()) {
        const text = (
          o.days.length > 1 ? `${o.name} (${o.days.length}×)` : o.name
        ).slice(0, ITEM_TEXT_MAX_LENGTH);
        // Free text never merges: adding again gives another line.
        batch.addText(text, {
          kind: "PLAN",
          recipeTitle: o.name.slice(0, 200),
          days: dayLabels(o.days),
        });
        linesAdded++;
      }
      await batch.write(tx);
      return { linesAdded, linesMerged };
    });
  }

  private async write<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.prisma.$transaction(fn, {
          timeout: TRANSACTION_TIMEOUT_MS,
        });
      } catch (err) {
        if (isDeadlock(err) && attempt < DEADLOCK_RETRIES) continue;
        throw err;
      }
    }
  }
}
