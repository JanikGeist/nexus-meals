import { NotFoundException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";

type Tx = Prisma.TransactionClient;

/**
 * Locks a week's row for the rest of the transaction. Everything that counts
 * or renumbers inside a week (slot limit, slot and entry positions) takes it
 * first, so concurrent edits of one week run one after the other.
 */
export async function lockWeek(tx: Tx, weekId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM plan_weeks WHERE id = ${weekId} FOR UPDATE`;
}

/** A week slot of the caller's, or 404 (also for someone else's). */
export async function ownedWeekSlot(
  db: Tx,
  ownerUserId: string,
  id: string,
): Promise<{ id: string; weekId: string; kcalTarget: number }> {
  const slot = await db.planWeekSlot.findFirst({
    where: { id, week: { ownerUserId } },
    select: { id: true, weekId: true, kcalTarget: true },
  });
  if (!slot) throw new NotFoundException("Meal not found");
  return slot;
}

/** Writes positions 0…n-1 in the given order. */
export async function renumber(
  ids: string[],
  update: (id: string, position: number) => Promise<unknown>,
): Promise<void> {
  for (const [position, id] of ids.entries()) await update(id, position);
}
