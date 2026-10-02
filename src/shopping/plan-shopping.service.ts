import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { isValidIsoWeek } from "../common/iso-week";
import { isDeadlock } from "../common/prisma-errors";
import { PrismaService } from "../prisma/prisma.service";
import { isUnitCode } from "../units/units";
import type {
  AddFromPlanDto,
  AddFromPlanResult,
  PlanCandidates,
  PlanCandidatesQueryDto,
} from "./dto/plan-shopping.dto";
import { addContribution, ensureList, loadLineStates, lockList } from "./store";

type Tx = Prisma.TransactionClient;

const DEADLOCK_RETRIES = 2;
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
 * the list (merge.ts). The entries are marked as added either way.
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
        addedToShoppingAt: true,
        recipe: { select: { id: true, title: true, basePortions: true } },
      },
    });
    const byRecipe = new Map<
      string,
      PlanCandidates["recipes"][number] & { dayList: number[] }
    >();
    let oneOffCount = 0;
    for (const e of entries) {
      if (!e.recipe) {
        oneOffCount++;
        continue;
      }
      const c = byRecipe.get(e.recipe.id) ?? {
        recipeId: e.recipe.id,
        title: e.recipe.title,
        basePortions: e.recipe.basePortions,
        plannedPortions: 0,
        entryIds: [],
        alreadyAddedEntryIds: [],
        days: "",
        dayList: [],
      };
      c.plannedPortions += e.portions ?? 0;
      c.entryIds.push(e.id);
      if (e.addedToShoppingAt) c.alreadyAddedEntryIds.push(e.id);
      c.dayList.push(e.day);
      byRecipe.set(e.recipe.id, c);
    }
    const recipes = [...byRecipe.values()]
      .map(({ dayList, ...c }) => ({ ...c, days: dayLabels(dayList) }))
      .sort((a, b) => a.title.localeCompare(b.title));
    return { recipes, oneOffCount };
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
      select: {
        id: true,
        day: true,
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
    if (entries.some((e) => !e.recipe)) {
      throw new BadRequestException("One-off items have no ingredients");
    }
    const portions = new Map(dto.portions.map((p) => [p.recipeId, p.portions]));
    if (portions.size !== dto.portions.length) {
      throw new BadRequestException("Each recipe may appear once in portions");
    }
    const recipes = new Map(entries.map((e) => [e.recipe!.id, e.recipe!]));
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

    const listId = await ensureList(this.prisma, ownerUserId);
    return this.write(async (tx) => {
      await lockList(tx, listId);
      let lines = await loadLineStates(tx, listId);
      let linesAdded = 0;
      let linesMerged = 0;
      for (const recipe of recipes.values()) {
        const count = portions.get(recipe.id)!;
        if (count === 0) continue;
        const days = dayLabels(
          entries.filter((e) => e.recipe!.id === recipe.id).map((e) => e.day),
        );
        const factor = new Prisma.Decimal(count).div(recipe.basePortions);
        for (const line of recipe.lines) {
          const unit = line.unit && isUnitCode(line.unit) ? line.unit : null;
          // Exact enough for the DECIMAL(14,3) column; display rounds later.
          const amount =
            line.amount && unit
              ? line.amount.mul(factor).toDecimalPlaces(3)
              : null;
          const result = await addContribution(
            tx,
            listId,
            lines,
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
          lines = result.lines;
          if (result.created) linesAdded++;
          else linesMerged++;
        }
      }
      await tx.planEntry.updateMany({
        where: { id: { in: dto.entryIds } },
        data: { addedToShoppingAt: new Date() },
      });
      return { linesAdded, linesMerged };
    });
  }

  private async write<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.prisma.$transaction(fn);
      } catch (err) {
        if (isDeadlock(err) && attempt < DEADLOCK_RETRIES) continue;
        throw err;
      }
    }
  }
}
