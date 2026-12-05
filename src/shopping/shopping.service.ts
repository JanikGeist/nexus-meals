import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { ProblemException, problemType } from "@nexusofconstructs/http";
import { formatAmount, parseAmount } from "../common/amount";
import { isDeadlock } from "../common/prisma-errors";
import { displayName } from "../ingredients/ingredient-names";
import { IngredientsService } from "../ingredients/ingredients.service";
import { PrismaService } from "../prisma/prisma.service";
import type { Unit } from "../units/units";
import { compareLines, displayQuantity } from "./display";
import type {
  AddItemDto,
  RemovedCount,
  ShoppingLineView,
  ShoppingListView,
  TickedLinesView,
  UpdateLineDto,
} from "./dto/shopping.dto";
import {
  addContribution,
  ensureList,
  ListBatch,
  loadLineStates,
  lockList,
} from "./store";

type Tx = Prisma.TransactionClient;

const DEADLOCK_RETRIES = 2;
const TICKED_SUMMARY_MAX = 200;

const lineFields = {
  id: true,
  ingredientId: true,
  dimensionKey: true,
  quantity: true,
  text: true,
  ticked: true,
  createdAt: true,
  ingredient: { select: { names: { select: { locale: true, name: true } } } },
  sources: {
    orderBy: { createdAt: "asc" },
    select: {
      kind: true,
      recipeTitle: true,
      portions: true,
      days: true,
      quantity: true,
      unit: true,
    },
  },
} satisfies Prisma.ShoppingLineSelect;

type LineRow = Prisma.ShoppingLineGetPayload<{ select: typeof lineFields }>;

/**
 * The user's continuous shopping list: stored lines that merge per
 * ingredient and unit (merge.ts), ticks, own items, remove ticked, clear.
 * Every change locks the list row. Planned meals are added by TKT-62
 * through the same merge.
 */
@Injectable()
export class ShoppingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ingredients: IngredientsService,
  ) {}

  async get(ownerUserId: string): Promise<ShoppingListView> {
    const rows = await this.prisma.shoppingLine.findMany({
      where: { list: { ownerUserId } },
      select: lineFields,
    });
    const lines = rows
      .map((row) => ({ row, view: toView(row) }))
      .sort((a, b) =>
        compareLines(
          { ...a.view, createdAt: a.row.createdAt },
          { ...b.view, createdAt: b.row.createdAt },
        ),
      )
      .map((x) => x.view);
    return {
      lines,
      counts: {
        total: lines.length,
        ticked: lines.filter((l) => l.ticked).length,
      },
    };
  }

  /** One line, 404 for someone else's. */
  async getLine(ownerUserId: string, id: string): Promise<ShoppingLineView> {
    const row = await this.prisma.shoppingLine.findFirst({
      where: { id, list: { ownerUserId } },
      select: lineFields,
    });
    if (!row) throw new NotFoundException("Line not found");
    return toView(row);
  }

  /** What `removeTicked` would remove: how many lines and their names. */
  async ticked(ownerUserId: string): Promise<TickedLinesView> {
    const lines = (await this.get(ownerUserId)).lines.filter((l) => l.ticked);
    const names = lines.map((l) => l.name).join(", ");
    const chars = Array.from(names);
    return {
      title: `${lines.length} ticked ${lines.length === 1 ? "line" : "lines"}`,
      summary:
        chars.length > TICKED_SUMMARY_MAX
          ? `${chars.slice(0, TICKED_SUMMARY_MAX - 1).join("")}…`
          : names,
      count: lines.length,
    };
  }

  async addItem(
    ownerUserId: string,
    dto: AddItemDto,
  ): Promise<ShoppingLineView> {
    const hasIngredient = dto.ingredientId !== undefined;
    if (hasIngredient === (dto.text !== undefined)) {
      throw new BadRequestException("Send either ingredientId or text");
    }
    if (!hasIngredient) {
      if (dto.amount !== undefined || dto.unit !== undefined) {
        throw new BadRequestException("A free-text item has no amount");
      }
      const listId = await ensureList(this.prisma, ownerUserId);
      const lineId = await this.write(async (tx) => {
        await lockList(tx, listId);
        const batch = new ListBatch(listId, []);
        const id = batch.addText(dto.text!, { kind: "OWN" });
        await batch.write(tx);
        return id;
      });
      return this.lineView(lineId);
    }
    if (dto.amount !== undefined && dto.unit === undefined) {
      throw new BadRequestException("An amount needs a unit");
    }
    await this.ingredients.assertUsableBy(ownerUserId, [dto.ingredientId!]);
    const listId = await ensureList(this.prisma, ownerUserId);
    const lineId = await this.write(async (tx) => {
      await lockList(tx, listId);
      return this.addOwn(tx, listId, dto.ingredientId!, dto.amount, dto.unit);
    });
    return this.lineView(lineId);
  }

  async updateLine(
    ownerUserId: string,
    id: string,
    dto: UpdateLineDto,
  ): Promise<ShoppingLineView> {
    const line = await this.getOwned(ownerUserId, id);
    const changesAmount = dto.amount !== undefined || dto.unit !== undefined;
    if (dto.text !== undefined && line.text === null) {
      throw new BadRequestException("Only a free-text item has text");
    }
    if (changesAmount) {
      if (line.ingredientId === null) {
        throw new BadRequestException("A free-text item has no amount");
      }
      if (line.sources.some((s) => s.kind !== "OWN")) {
        throw new BadRequestException(
          "Only lines with own items only can change their amount",
        );
      }
      if (dto.amount != null && dto.unit == null) {
        throw new BadRequestException("An amount needs a unit");
      }
    }

    const lineId = await this.write(async (tx) => {
      await lockList(tx, line.listId);
      if (changesAmount) {
        // Re-added as an own item, so it merges by the usual rules.
        await tx.shoppingLine.delete({ where: { id } });
        return this.addOwn(
          tx,
          line.listId,
          line.ingredientId!,
          dto.amount ?? undefined,
          dto.unit ?? undefined,
          dto.ticked ?? line.ticked,
        );
      }
      await tx.shoppingLine.update({
        where: { id },
        data: {
          ...(dto.text === undefined ? {} : { text: dto.text }),
          ...(dto.ticked === undefined
            ? {}
            : { ticked: dto.ticked, tickedAt: dto.ticked ? new Date() : null }),
        },
      });
      return id;
    });
    return this.lineView(lineId);
  }

  async deleteLine(ownerUserId: string, id: string): Promise<void> {
    const line = await this.getOwned(ownerUserId, id);
    await this.write(async (tx) => {
      await lockList(tx, line.listId);
      await tx.shoppingLine.delete({ where: { id } });
    });
  }

  removeTicked(ownerUserId: string): Promise<RemovedCount> {
    return this.removeWhere(ownerUserId, { ticked: true });
  }

  /**
   * Removes the ticked lines only if there are exactly `expectedCount` of
   * them (counted under the list lock): otherwise 409 and nothing changes.
   */
  async removeTickedExpecting(
    ownerUserId: string,
    expectedCount: number,
  ): Promise<RemovedCount> {
    const list = await this.prisma.shoppingList.findUnique({
      where: { ownerUserId },
      select: { id: true },
    });
    if (!list) {
      if (expectedCount === 0) return { removed: 0 };
      throw tickedChanged(0);
    }
    return this.write(async (tx) => {
      await lockList(tx, list.id);
      const ticked = await tx.shoppingLine.count({
        where: { listId: list.id, ticked: true },
      });
      if (ticked !== expectedCount) throw tickedChanged(ticked);
      const { count } = await tx.shoppingLine.deleteMany({
        where: { listId: list.id, ticked: true },
      });
      return { removed: count };
    });
  }

  clear(ownerUserId: string): Promise<RemovedCount> {
    return this.removeWhere(ownerUserId, {});
  }

  private async removeWhere(
    ownerUserId: string,
    where: Prisma.ShoppingLineWhereInput,
  ): Promise<RemovedCount> {
    const list = await this.prisma.shoppingList.findUnique({
      where: { ownerUserId },
      select: { id: true },
    });
    if (!list) return { removed: 0 };
    return this.write(async (tx) => {
      await lockList(tx, list.id);
      const { count } = await tx.shoppingLine.deleteMany({
        where: { listId: list.id, ...where },
      });
      return { removed: count };
    });
  }

  /** Adds an own item to a locked list; returns the line it landed on. */
  private async addOwn(
    tx: Tx,
    listId: string,
    ingredientId: string,
    amount: string | number | undefined,
    unit: Unit | undefined,
    ticked = false,
  ): Promise<string> {
    const parsed = amount === undefined ? null : parseAmount(amount);
    const withUnit = parsed === null ? null : (unit ?? null);
    const lines = await loadLineStates(tx, listId);
    const { lineId, created } = await addContribution(
      tx,
      listId,
      lines,
      { ingredientId, amount: parsed, unit: withUnit },
      { kind: "OWN", quantity: parsed, unit: withUnit },
    );
    // An edited, ticked line stays ticked when it becomes a line of its own.
    if (created && ticked) {
      await tx.shoppingLine.update({
        where: { id: lineId },
        data: { ticked: true, tickedAt: new Date() },
      });
    }
    return lineId;
  }

  private async lineView(id: string): Promise<ShoppingLineView> {
    return toView(
      await this.prisma.shoppingLine.findUniqueOrThrow({
        where: { id },
        select: lineFields,
      }),
    );
  }

  /** 404 for someone else's line, so its existence is not leaked. */
  private async getOwned(ownerUserId: string, id: string) {
    const line = await this.prisma.shoppingLine.findFirst({
      where: { id, list: { ownerUserId } },
      select: {
        id: true,
        listId: true,
        ingredientId: true,
        text: true,
        ticked: true,
        sources: { select: { kind: true } },
      },
    });
    if (!line) throw new NotFoundException("Line not found");
    return line;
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

export function toView(row: LineRow): ShoppingLineView {
  const shown = displayQuantity(row.dimensionKey, row.quantity);
  return {
    id: row.id,
    ingredientId: row.ingredientId,
    name: row.ingredient ? displayName(row.ingredient) : (row.text ?? ""),
    quantity: shown.quantity,
    unit: shown.unit,
    exactQuantity: formatAmount(row.quantity),
    dimensionKey: row.dimensionKey,
    ticked: row.ticked,
    isOwnItem: row.sources.every((s) => s.kind === "OWN"),
    sources: row.sources.map((s) => ({
      kind: s.kind as "PLAN" | "OWN",
      recipeTitle: s.recipeTitle,
      portions: s.portions,
      days: s.days,
      quantity: formatAmount(s.quantity),
      unit: s.unit,
    })),
  };
}

function tickedChanged(ticked: number): ProblemException {
  return new ProblemException({
    status: 409,
    type: problemType("ticked-lines-changed"),
    title: "Ticked lines changed",
    detail:
      "The number of ticked lines is not the one that was approved. Nothing was removed. Read meals_shopping_ticked again and ask again.",
    extensions: { ticked },
  });
}
