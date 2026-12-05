import { randomUUID } from "node:crypto";
import { ProblemException, problemType } from "@nexusofconstructs/http";
import type { Prisma } from "@prisma/client";
import { isUniqueViolation } from "../common/prisma-errors";
import {
  applyPlan,
  planMerge,
  type Contribution,
  type LineState,
} from "./merge";

type Tx = Prisma.TransactionClient;

/** Lines on one list, ticked ones included (TKT-128). */
export const MAX_LINES = 500;

/** Snapshot of where a contribution came from (no FK to recipes). */
export interface SourceData {
  kind: "PLAN" | "OWN";
  recipeTitle?: string | null;
  portions?: number | null;
  days?: string | null;
  quantity?: Prisma.Decimal | null;
  unit?: string | null;
}

/** The user's list id, creating the list on first use. */
export async function ensureList(db: Tx, ownerUserId: string): Promise<string> {
  const existing = await db.shoppingList.findUnique({
    where: { ownerUserId },
    select: { id: true },
  });
  if (existing) return existing.id;
  try {
    return (
      await db.shoppingList.create({
        data: { ownerUserId },
        select: { id: true },
      })
    ).id;
  } catch (err) {
    // A parallel request created it first.
    if (!isUniqueViolation(err)) throw err;
    const list = await db.shoppingList.findUnique({
      where: { ownerUserId },
      select: { id: true },
    });
    if (!list) throw err;
    return list.id;
  }
}

/**
 * Locks the list for the rest of the transaction: every change to a user's
 * list runs one after the other, so two merges can't both create a line.
 */
export async function lockList(tx: Tx, listId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM shopping_lists WHERE id = ${listId} FOR UPDATE`;
}

export function loadLineStates(tx: Tx, listId: string): Promise<LineState[]> {
  return tx.shoppingLine.findMany({
    where: { listId, ingredientId: { not: null } },
    select: {
      id: true,
      ingredientId: true,
      dimensionKey: true,
      quantity: true,
      ticked: true,
      createdAt: true,
    },
  });
}

/**
 * A batch of additions to one locked list. The merges are planned in memory
 * (see merge.ts) and written by `write` in a few statements, whatever the
 * size: one insert for the new lines, one for all sources, and one update per
 * existing line that changed. New lines get ascending `createdAt`, 1 ms
 * apart, so the list shows them in the order they were added.
 */
export class ListBatch {
  private readonly created = new Map<string, NewLine>();
  private readonly updated = new Map<string, LineChange>();
  private readonly sources: (SourceData & { lineId: string })[] = [];

  constructor(
    private readonly listId: string,
    private lines: LineState[],
    private readonly now = new Date(),
  ) {}

  /** Merges one contribution; returns the line it landed on. */
  add(
    c: Contribution,
    source: SourceData,
  ): { lineId: string; created: boolean } {
    const plan = planMerge(this.lines, c);
    let lineId: string;
    if (plan.kind === "create") {
      lineId = randomUUID();
      this.created.set(lineId, {
        ingredientId: c.ingredientId,
        dimensionKey: plan.dimensionKey,
        quantity: plan.quantity,
      });
    } else {
      lineId = plan.lineId;
      const change = {
        dimensionKey: plan.dimensionKey,
        quantity: plan.quantity,
      };
      const fresh = this.created.get(lineId);
      if (fresh) Object.assign(fresh, change);
      else this.updated.set(lineId, change);
    }
    this.sources.push({ lineId, ...source });
    this.lines = applyPlan(this.lines, c, plan, lineId, this.now);
    return { lineId, created: plan.kind === "create" };
  }

  /** A free-text line: never merges, adding again gives another line. */
  addText(text: string, source: SourceData): string {
    const lineId = randomUUID();
    this.created.set(lineId, { text });
    this.sources.push({ lineId, ...source });
    return lineId;
  }

  /** Refuses the whole batch when its new lines would pass MAX_LINES. */
  async write(tx: Tx): Promise<void> {
    if (this.created.size > 0) {
      const existing = await tx.shoppingLine.count({
        where: { listId: this.listId },
      });
      if (existing + this.created.size > MAX_LINES) {
        throw new ProblemException({
          status: 400,
          type: problemType("shopping-line-limit"),
          title: "Shopping list full",
          detail: `At most ${MAX_LINES} lines on the list; remove some first`,
        });
      }
      const start = this.now.getTime();
      await tx.shoppingLine.createMany({
        data: [...this.created].map(([id, line], i) => ({
          id,
          listId: this.listId,
          ...line,
          createdAt: new Date(start + i),
        })),
      });
    }
    for (const [id, data] of this.updated) {
      await tx.shoppingLine.update({ where: { id }, data });
    }
    if (this.sources.length > 0) {
      await tx.shoppingLineSource.createMany({ data: this.sources });
    }
  }
}

interface LineChange {
  dimensionKey: string;
  quantity: Prisma.Decimal | null;
}

type NewLine = ({ ingredientId: string } & LineChange) | { text: string };

/**
 * Merges one contribution into the list (see merge.ts) and records its
 * source. Returns the line it landed on and whether it was created.
 */
export async function addContribution(
  tx: Tx,
  listId: string,
  lines: LineState[],
  c: Contribution,
  source: SourceData,
): Promise<{ lineId: string; created: boolean }> {
  const batch = new ListBatch(listId, lines);
  const result = batch.add(c, source);
  await batch.write(tx);
  return result;
}

/**
 * Re-points the user's shopping lines from one ingredient to another (after
 * "replace with global") and merges unticked lines that now share ingredient
 * and unit key: the oldest keeps the summed quantity and all sources. Runs in
 * the caller's transaction and locks only this user's list.
 */
export async function repointLines(
  tx: Tx,
  ownerUserId: string,
  fromIngredientId: string,
  toIngredientId: string,
): Promise<void> {
  const list = await tx.shoppingList.findUnique({
    where: { ownerUserId },
    select: { id: true },
  });
  if (!list) return;
  await lockList(tx, list.id);
  await tx.shoppingLine.updateMany({
    where: { listId: list.id, ingredientId: fromIngredientId },
    data: { ingredientId: toIngredientId },
  });
  const lines = await tx.shoppingLine.findMany({
    where: { listId: list.id, ingredientId: toIngredientId, ticked: false },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, dimensionKey: true, quantity: true },
  });
  const groups = new Map<string | null, typeof lines>();
  for (const l of lines) {
    groups.set(l.dimensionKey, [...(groups.get(l.dimensionKey) ?? []), l]);
  }
  for (const group of groups.values()) {
    const [keep, ...rest] = group;
    if (!keep || rest.length === 0) continue;
    let quantity = keep.quantity;
    for (const r of rest) {
      if (r.quantity)
        quantity = quantity ? quantity.add(r.quantity) : r.quantity;
    }
    const restIds = rest.map((r) => r.id);
    await tx.shoppingLineSource.updateMany({
      where: { lineId: { in: restIds } },
      data: { lineId: keep.id },
    });
    await tx.shoppingLine.deleteMany({ where: { id: { in: restIds } } });
    await tx.shoppingLine.update({
      where: { id: keep.id },
      data: { quantity },
    });
  }
}
