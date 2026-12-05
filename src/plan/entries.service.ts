import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ProblemException, problemType } from "@nexusofconstructs/http";
import type { Prisma } from "@prisma/client";
import { weekDays } from "../common/iso-week";
import { isDeadlock } from "../common/prisma-errors";
import { PrismaService } from "../prisma/prisma.service";
import {
  MAX_CELL_ENTRIES,
  type CreateEntryDto,
  type UpdateEntryDto,
} from "./dto/plan.dto";
import type {
  PlanEntryDetailView,
  PlanEntryView,
} from "./dto/week-response.dto";
import { lockWeek, ownedWeekSlot, renumber } from "./plan-access";
import { toEntryView, weekdayName } from "./week-view";

type Tx = Prisma.TransactionClient;

const DEADLOCK_RETRIES = 2;

const entryFields = {
  id: true,
  weekSlotId: true,
  day: true,
  position: true,
  recipeId: true,
  portions: true,
  oneOffName: true,
  oneOffKcal: true,
  recipe: { select: { title: true, kcalPerPortion: true } },
} satisfies Prisma.PlanEntrySelect;

/**
 * Plan entries: a recipe with whole portions or a one-off item, in a week
 * slot on a day. Positions are per cell (slot + day) and kept contiguous
 * under the week's row lock. Every referenced slot and recipe must be the
 * caller's; anything else is a 404, so nothing about it leaks.
 */
@Injectable()
export class EntriesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(
    ownerUserId: string,
    dto: CreateEntryDto,
  ): Promise<PlanEntryView> {
    const isRecipe = dto.recipeId !== undefined || dto.portions !== undefined;
    const isOneOff =
      dto.oneOffName !== undefined || dto.oneOffKcal !== undefined;
    if (isRecipe === isOneOff) {
      throw new BadRequestException(
        "Send either recipeId + portions or oneOffName + oneOffKcal",
      );
    }
    if (
      isRecipe &&
      (dto.recipeId === undefined || dto.portions === undefined)
    ) {
      throw new BadRequestException(
        "A recipe entry needs recipeId and portions",
      );
    }
    if (
      isOneOff &&
      (dto.oneOffName === undefined || dto.oneOffKcal === undefined)
    ) {
      throw new BadRequestException(
        "A one-off entry needs oneOffName and oneOffKcal",
      );
    }
    const slot = await ownedWeekSlot(this.prisma, ownerUserId, dto.weekSlotId);
    if (isRecipe) await this.assertOwnRecipe(ownerUserId, dto.recipeId!);

    return this.write(async (tx) => {
      await lockWeek(tx, slot.weekId);
      const position = await tx.planEntry.count({
        where: { weekSlotId: slot.id, day: dto.day },
      });
      if (position >= MAX_CELL_ENTRIES) throw cellFull();
      const row = await tx.planEntry.create({
        data: {
          weekSlotId: slot.id,
          day: dto.day,
          position,
          ...(isRecipe
            ? { recipeId: dto.recipeId, portions: dto.portions }
            : { oneOffName: dto.oneOffName, oneOffKcal: dto.oneOffKcal }),
        },
        select: entryFields,
      });
      return toEntryView(row);
    });
  }

  /** One entry with its meal's name and calendar day; someone else's is a 404. */
  async get(ownerUserId: string, id: string): Promise<PlanEntryDetailView> {
    const row = await this.prisma.planEntry.findFirst({
      where: { id, weekSlot: { week: { ownerUserId } } },
      select: {
        ...entryFields,
        weekSlot: {
          select: {
            name: true,
            week: { select: { isoYear: true, isoWeek: true } },
          },
        },
      },
    });
    if (!row) throw new NotFoundException("Entry not found");
    const { isoYear, isoWeek } = row.weekSlot.week;
    return {
      ...toEntryView(row),
      slotName: row.weekSlot.name,
      date: weekDays(isoYear, isoWeek)[row.day - 1] ?? "",
      weekday: weekdayName(row.day),
    };
  }

  async update(
    ownerUserId: string,
    id: string,
    dto: UpdateEntryDto,
  ): Promise<PlanEntryView> {
    const entry = await this.getOwned(ownerUserId, id);
    const isRecipe = entry.recipeId !== null;
    if (
      isRecipe &&
      (dto.oneOffName !== undefined || dto.oneOffKcal !== undefined)
    ) {
      throw new BadRequestException(
        "A recipe entry has no one-off name or kcal",
      );
    }
    if (!isRecipe && dto.portions !== undefined) {
      throw new BadRequestException("A one-off entry has no portions");
    }
    const moving =
      dto.weekSlotId !== undefined ||
      dto.day !== undefined ||
      dto.position !== undefined;
    let targetSlotId = entry.weekSlotId;
    if (dto.weekSlotId !== undefined && dto.weekSlotId !== entry.weekSlotId) {
      const target = await ownedWeekSlot(
        this.prisma,
        ownerUserId,
        dto.weekSlotId,
      );
      if (target.weekId !== entry.weekSlot.weekId) {
        throw new BadRequestException("Entries move only within their week");
      }
      targetSlotId = target.id;
    }
    const targetDay = dto.day ?? entry.day;

    return this.write(async (tx) => {
      await lockWeek(tx, entry.weekSlot.weekId);
      await tx.planEntry.update({
        where: { id },
        data: {
          ...(dto.portions === undefined ? {} : { portions: dto.portions }),
          ...(dto.oneOffName === undefined
            ? {}
            : { oneOffName: dto.oneOffName }),
          ...(dto.oneOffKcal === undefined
            ? {}
            : { oneOffKcal: dto.oneOffKcal }),
        },
      });
      if (moving) {
        await this.move(tx, entry, targetSlotId, targetDay, dto.position);
      }
      return toEntryView(
        await tx.planEntry.findUniqueOrThrow({
          where: { id },
          select: entryFields,
        }),
      );
    });
  }

  async delete(ownerUserId: string, id: string): Promise<void> {
    const entry = await this.getOwned(ownerUserId, id);
    await this.write(async (tx) => {
      await lockWeek(tx, entry.weekSlot.weekId);
      await tx.planEntry.delete({ where: { id } });
      await this.compact(tx, entry.weekSlotId, entry.day);
    });
  }

  /** Takes the entry out of its cell and inserts it into the target cell. */
  private async move(
    tx: Tx,
    entry: { id: string; weekSlotId: string; day: number },
    slotId: string,
    day: number,
    position: number | undefined,
  ): Promise<void> {
    const sameCell = entry.weekSlotId === slotId && entry.day === day;
    const target = (await this.cell(tx, slotId, day)).filter(
      (eid) => eid !== entry.id,
    );
    if (!sameCell && target.length >= MAX_CELL_ENTRIES) throw cellFull();
    const at = Math.min(position ?? target.length, target.length);
    target.splice(at, 0, entry.id);
    await renumber(target, (eid, p) =>
      tx.planEntry.update({
        where: { id: eid },
        data: { position: p, weekSlotId: slotId, day },
      }),
    );
    if (!sameCell) await this.compact(tx, entry.weekSlotId, entry.day);
  }

  private async compact(tx: Tx, slotId: string, day: number): Promise<void> {
    await renumber(await this.cell(tx, slotId, day), (eid, position) =>
      tx.planEntry.update({ where: { id: eid }, data: { position } }),
    );
  }

  private async cell(tx: Tx, slotId: string, day: number): Promise<string[]> {
    const rows = await tx.planEntry.findMany({
      where: { weekSlotId: slotId, day },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  private async getOwned(ownerUserId: string, id: string) {
    const entry = await this.prisma.planEntry.findFirst({
      where: { id, weekSlot: { week: { ownerUserId } } },
      select: {
        id: true,
        weekSlotId: true,
        day: true,
        recipeId: true,
        weekSlot: { select: { weekId: true } },
      },
    });
    if (!entry) throw new NotFoundException("Entry not found");
    return entry;
  }

  private async assertOwnRecipe(
    ownerUserId: string,
    recipeId: string,
  ): Promise<void> {
    const recipe = await this.prisma.recipe.findFirst({
      where: { id: recipeId, ownerUserId },
      select: { id: true },
    });
    if (!recipe) throw new NotFoundException("Recipe not found");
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

function cellFull(): ProblemException {
  return new ProblemException({
    status: 400,
    type: problemType("entry-limit"),
    title: "Too many entries",
    detail: `At most ${MAX_CELL_ENTRIES} entries per meal and day`,
  });
}
