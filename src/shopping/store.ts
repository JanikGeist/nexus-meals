import type { Prisma } from "@prisma/client";
import { isUniqueViolation } from "../common/prisma-errors";
import {
  applyPlan,
  planMerge,
  type Contribution,
  type LineState,
} from "./merge";

type Tx = Prisma.TransactionClient;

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
 * Merges one contribution into the list (see merge.ts) and records its
 * source. Returns the updated in-memory lines and whether a line was created.
 */
export async function addContribution(
  tx: Tx,
  listId: string,
  lines: LineState[],
  c: Contribution,
  source: SourceData,
): Promise<{ lines: LineState[]; lineId: string; created: boolean }> {
  const plan = planMerge(lines, c);
  let lineId: string;
  if (plan.kind === "update") {
    await tx.shoppingLine.update({
      where: { id: plan.lineId },
      data: { dimensionKey: plan.dimensionKey, quantity: plan.quantity },
    });
    lineId = plan.lineId;
  } else {
    lineId = (
      await tx.shoppingLine.create({
        data: {
          listId,
          ingredientId: c.ingredientId,
          dimensionKey: plan.dimensionKey,
          quantity: plan.quantity,
        },
        select: { id: true },
      })
    ).id;
  }
  await tx.shoppingLineSource.create({ data: { lineId, ...source } });
  return {
    lines: applyPlan(lines, c, plan, lineId, new Date()),
    lineId,
    created: plan.kind === "create",
  };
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
