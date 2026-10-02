import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { isUniqueViolation } from "../common/prisma-errors";
import { cleanName, normalizeName } from "../ingredients/ingredient-names";
import { PrismaService } from "../prisma/prisma.service";
import {
  MAX_SLOTS,
  type CreateSlotDto,
  type ReorderSlotsDto,
  type UpdateSlotDto,
} from "./dto/save-slot.dto";
import type { SlotList, SlotView } from "./dto/slot-response.dto";

type Tx = Prisma.TransactionClient;

const slotFields = {
  id: true,
  name: true,
  kcalTarget: true,
  position: true,
} satisfies Prisma.MealSlotTemplateSelect;

/** How often a transaction that lost a deadlock is tried again. */
const DEADLOCK_RETRIES = 2;

/**
 * The user's meal slot templates. The count limit and the positions are kept
 * under a lock on the user's rows, so two tabs adding at once can't get past 8
 * or end up with duplicate positions.
 */
@Injectable()
export class SlotsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(ownerUserId: string): Promise<SlotList> {
    return toList(await this.findAll(this.prisma, ownerUserId));
  }

  async create(ownerUserId: string, dto: CreateSlotDto): Promise<SlotView> {
    return this.write(async (tx) => {
      const ids = await lockSlots(tx, ownerUserId);
      if (ids.length >= MAX_SLOTS) {
        throw new BadRequestException({
          statusCode: 400,
          code: "SLOT_LIMIT",
          message: `At most ${MAX_SLOTS} meals per day`,
        });
      }
      return tx.mealSlotTemplate.create({
        data: {
          ownerUserId,
          ...names(dto.name),
          kcalTarget: dto.kcalTarget,
          position: ids.length,
        },
        select: slotFields,
      });
    });
  }

  async update(
    ownerUserId: string,
    id: string,
    dto: UpdateSlotDto,
  ): Promise<SlotView> {
    await this.getOwned(ownerUserId, id);
    return this.write((tx) =>
      tx.mealSlotTemplate.update({
        where: { id },
        data: {
          ...(dto.name === undefined ? {} : names(dto.name)),
          ...(dto.kcalTarget === undefined
            ? {}
            : { kcalTarget: dto.kcalTarget }),
        },
        select: slotFields,
      }),
    );
  }

  /** Removes the slot and closes the gap in the positions. */
  async delete(ownerUserId: string, id: string): Promise<void> {
    await this.write(async (tx) => {
      const ids = await lockSlots(tx, ownerUserId);
      if (!ids.includes(id)) throw new NotFoundException("Meal not found");
      await tx.mealSlotTemplate.delete({ where: { id } });
      await setPositions(
        tx,
        ids.filter((other) => other !== id),
      );
    });
  }

  /** `ids` must be exactly the caller's slots, in the new order. */
  async reorder(ownerUserId: string, dto: ReorderSlotsDto): Promise<SlotList> {
    return this.write(async (tx) => {
      const ids = await lockSlots(tx, ownerUserId);
      const wanted = new Set(dto.ids);
      if (wanted.size !== ids.length || !ids.every((id) => wanted.has(id))) {
        throw new BadRequestException(
          "ids must list each of your meals exactly once",
        );
      }
      await setPositions(tx, dto.ids);
      return toList(await this.findAll(tx, ownerUserId));
    });
  }

  private findAll(db: Tx, ownerUserId: string): Promise<SlotView[]> {
    return db.mealSlotTemplate.findMany({
      where: { ownerUserId },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      select: slotFields,
    });
  }

  /** 404 (not 403) for someone else's slot, so existence is not leaked. */
  private async getOwned(ownerUserId: string, id: string): Promise<void> {
    const slot = await this.prisma.mealSlotTemplate.findFirst({
      where: { id, ownerUserId },
      select: { id: true },
    });
    if (!slot) throw new NotFoundException("Meal not found");
  }

  /**
   * Runs `fn` in a transaction. A duplicate name becomes a 409. When the user
   * has no slots yet, the row lock is a gap lock, so two first inserts can
   * deadlock; the loser is simply run again and then sees the winner's row.
   */
  private async write<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.prisma.$transaction(fn);
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new ConflictException("You already have a meal with that name");
        }
        if (isDeadlock(err) && attempt < DEADLOCK_RETRIES) continue;
        throw err;
      }
    }
  }
}

/** Locks the user's slot rows and returns their ids in position order. */
async function lockSlots(tx: Tx, ownerUserId: string): Promise<string[]> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM meal_slot_templates
    WHERE owner_user_id = ${ownerUserId}
    ORDER BY position, created_at
    FOR UPDATE`;
  return rows.map((r) => r.id);
}

async function setPositions(tx: Tx, ids: string[]): Promise<void> {
  for (const [position, id] of ids.entries()) {
    await tx.mealSlotTemplate.update({ where: { id }, data: { position } });
  }
}

function names(name: string) {
  return { name: cleanName(name), nameNormalized: normalizeName(name) };
}

function toList(slots: SlotView[]): SlotList {
  return {
    slots,
    dayTargetKcal: slots.reduce((sum, s) => sum + s.kcalTarget, 0),
  };
}

/** MySQL deadlock (1213) or lock wait timeout, as Prisma reports them. */
export function isDeadlock(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2034") return true;
    if (err.code === "P2010") {
      const code = (err.meta as { code?: string } | undefined)?.code;
      return code === "1213" || code === "1205";
    }
  }
  return false;
}
