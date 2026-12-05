import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ProblemException, problemType } from "@nexusofconstructs/http";
import type { Prisma } from "@prisma/client";
import { formatDay, toDateOnly } from "../common/date";
import {
  isoDayOfWeek,
  isoWeekOf,
  isValidIsoWeek,
  mondayOf,
  weekDays,
} from "../common/iso-week";
import { isDeadlock, isUniqueViolation } from "../common/prisma-errors";
import { cleanName, normalizeName } from "../ingredients/ingredient-names";
import { PrismaService } from "../prisma/prisma.service";
import { MAX_SLOTS } from "../settings/dto/save-slot.dto";
import { SlotsService } from "../settings/slots.service";
import type {
  ClearResult,
  DayView,
  WeekSlotView,
  WeekView,
} from "./dto/week-response.dto";
import { lockWeek, ownedWeekSlot, renumber } from "./plan-access";
import {
  summarizeEntries,
  toEntryView,
  weekdayName,
  weekTotals,
} from "./week-view";

type Tx = Prisma.TransactionClient;

const DEADLOCK_RETRIES = 2;

const slotFields = {
  id: true,
  name: true,
  kcalTarget: true,
  position: true,
} satisfies Prisma.PlanWeekSlotSelect;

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
 * ISO weeks of the plan. A week that nobody edited is virtual: it shows the
 * current slot templates and has no rows. The first edit materializes it,
 * copying the templates into the week's own slots.
 */
@Injectable()
export class WeeksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly templates: SlotsService,
  ) {}

  async get(
    ownerUserId: string,
    isoYear: number,
    isoWeek: number,
  ): Promise<WeekView> {
    assertWeek(isoYear, isoWeek);
    const week = await this.findWeek(
      this.prisma,
      ownerUserId,
      isoYear,
      isoWeek,
    );
    if (week) return this.view(this.prisma, week.id, isoYear, isoWeek);
    const { slots } = await this.templates.list(ownerUserId);
    return buildView(
      false,
      isoYear,
      isoWeek,
      slots.map((s) => ({ ...s, id: null })),
      [],
    );
  }

  /** Idempotent: an existing week is returned as it is. */
  async materialize(
    ownerUserId: string,
    isoYear: number,
    isoWeek: number,
  ): Promise<WeekView> {
    const weekId = await this.ensureWeek(ownerUserId, isoYear, isoWeek);
    return this.view(this.prisma, weekId, isoYear, isoWeek);
  }

  /** The week's id, materializing it from the templates if needed. */
  async ensureWeek(
    ownerUserId: string,
    isoYear: number,
    isoWeek: number,
  ): Promise<string> {
    assertWeek(isoYear, isoWeek);
    const existing = await this.findWeek(
      this.prisma,
      ownerUserId,
      isoYear,
      isoWeek,
    );
    if (existing) return existing.id;
    const { slots } = await this.templates.list(ownerUserId);
    if (slots.length === 0) {
      throw new ProblemException({
        status: 409,
        type: problemType("no-slots"),
        title: "No meals set up",
        detail: "Set up your meals first",
      });
    }
    try {
      const week = await this.prisma.planWeek.create({
        data: {
          ownerUserId,
          isoYear,
          isoWeek,
          weekStart: mondayOf(isoYear, isoWeek),
          slots: {
            create: slots.map((s) => ({
              name: s.name,
              nameNormalized: normalizeName(s.name),
              kcalTarget: s.kcalTarget,
              position: s.position,
            })),
          },
        },
        select: { id: true },
      });
      return week.id;
    } catch (err) {
      // Another request (a second tab, SSR and client) created it first.
      if (!isUniqueViolation(err)) throw err;
      const week = await this.findWeek(
        this.prisma,
        ownerUserId,
        isoYear,
        isoWeek,
      );
      if (!week) throw err;
      return week.id;
    }
  }

  // ── Week slots ────────────────────────────────────────────────────────────

  async addSlot(
    ownerUserId: string,
    isoYear: number,
    isoWeek: number,
    dto: { name: string; kcalTarget: number },
  ): Promise<WeekSlotView> {
    const weekId = await this.ensureWeek(ownerUserId, isoYear, isoWeek);
    return this.write(async (tx) => {
      await lockWeek(tx, weekId);
      const count = await tx.planWeekSlot.count({ where: { weekId } });
      if (count >= MAX_SLOTS) {
        throw new ProblemException({
          status: 400,
          type: problemType("slot-limit"),
          title: "Too many meals",
          detail: `At most ${MAX_SLOTS} meals per day`,
        });
      }
      return tx.planWeekSlot.create({
        data: {
          weekId,
          ...names(dto.name),
          kcalTarget: dto.kcalTarget,
          position: count,
        },
        select: slotFields,
      });
    });
  }

  async updateSlot(
    ownerUserId: string,
    id: string,
    dto: { name?: string; kcalTarget?: number },
  ): Promise<WeekSlotView> {
    await ownedWeekSlot(this.prisma, ownerUserId, id);
    return this.write((tx) =>
      tx.planWeekSlot.update({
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

  /** Without `force`, a slot that holds entries is a 409 slot-has-entries problem. */
  async deleteSlot(
    ownerUserId: string,
    id: string,
    force: boolean,
  ): Promise<void> {
    const slot = await ownedWeekSlot(this.prisma, ownerUserId, id);
    await this.write(async (tx) => {
      await lockWeek(tx, slot.weekId);
      const entries = await tx.planEntry.count({ where: { weekSlotId: id } });
      if (entries > 0 && !force) {
        throw new ProblemException({
          status: 409,
          type: problemType("slot-has-entries"),
          title: "Meal has planned items",
          detail: `This meal has ${entries} planned item(s)`,
          extensions: { entries },
        });
      }
      // Entries cascade with the slot.
      await tx.planWeekSlot.delete({ where: { id } });
      const rest = await tx.planWeekSlot.findMany({
        where: { weekId: slot.weekId },
        orderBy: { position: "asc" },
        select: { id: true },
      });
      await renumber(
        rest.map((r) => r.id),
        (sid, position) =>
          tx.planWeekSlot.update({ where: { id: sid }, data: { position } }),
      );
    });
  }

  async reorderSlots(
    ownerUserId: string,
    isoYear: number,
    isoWeek: number,
    ids: string[],
  ): Promise<WeekView> {
    assertWeek(isoYear, isoWeek);
    const week = await this.findWeek(
      this.prisma,
      ownerUserId,
      isoYear,
      isoWeek,
    );
    if (!week) throw new NotFoundException("This week has no own meals yet");
    await this.write(async (tx) => {
      await lockWeek(tx, week.id);
      const current = await tx.planWeekSlot.findMany({
        where: { weekId: week.id },
        select: { id: true },
      });
      const wanted = new Set(ids);
      if (
        wanted.size !== current.length ||
        !current.every((s) => wanted.has(s.id))
      ) {
        throw new BadRequestException(
          "ids must list each of the week's meals exactly once",
        );
      }
      await renumber(ids, (sid, position) =>
        tx.planWeekSlot.update({ where: { id: sid }, data: { position } }),
      );
    });
    return this.view(this.prisma, week.id, isoYear, isoWeek);
  }

  // ── Clearing ──────────────────────────────────────────────────────────────

  /** Removes the entries of one day or the whole week; slots stay. */
  async clear(
    ownerUserId: string,
    isoYear: number,
    isoWeek: number,
    day: number | undefined,
  ): Promise<ClearResult> {
    assertWeek(isoYear, isoWeek);
    const week = await this.findWeek(
      this.prisma,
      ownerUserId,
      isoYear,
      isoWeek,
    );
    if (!week) return { removed: 0 };
    const { count } = await this.prisma.planEntry.deleteMany({
      where: {
        weekSlot: { weekId: week.id },
        ...(day === undefined ? {} : { day }),
      },
    });
    return { removed: count };
  }

  /** What is planned on one calendar day (its week need not be opened). */
  async day(ownerUserId: string, date: string): Promise<DayView> {
    const { isoYear, isoWeek, day } = dayOf(date);
    const week = await this.get(ownerUserId, isoYear, isoWeek);
    const slotAt = new Map(week.slots.map((s, i) => [s.id, { ...s, i }]));
    const entries = week.entries
      .filter((e) => e.day === day)
      .sort(
        (a, b) =>
          (slotAt.get(a.weekSlotId)?.i ?? 0) -
            (slotAt.get(b.weekSlotId)?.i ?? 0) || a.position - b.position,
      )
      .map((e) => ({
        ...e,
        slotName: slotAt.get(e.weekSlotId)?.name ?? "",
        date,
        weekday: weekdayName(day),
      }));
    return {
      date,
      weekday: weekdayName(day),
      title: `${weekdayName(day)} ${date}`,
      entryCount: entries.length,
      kcal: entries.reduce((sum, e) => sum + e.kcal, 0),
      summary: summarizeEntries(entries),
      entries,
    };
  }

  /** Removes everything planned on one calendar day; the meals stay. */
  clearDay(ownerUserId: string, date: string): Promise<ClearResult> {
    const { isoYear, isoWeek, day } = dayOf(date);
    return this.clear(ownerUserId, isoYear, isoWeek, day);
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  async view(
    db: Tx,
    weekId: string,
    isoYear: number,
    isoWeek: number,
  ): Promise<WeekView> {
    const slots = await db.planWeekSlot.findMany({
      where: { weekId },
      orderBy: { position: "asc" },
      select: slotFields,
    });
    const entries = await db.planEntry.findMany({
      where: { weekSlot: { weekId } },
      orderBy: [{ day: "asc" }, { position: "asc" }, { createdAt: "asc" }],
      select: entryFields,
    });
    return buildView(true, isoYear, isoWeek, slots, entries.map(toEntryView));
  }

  private findWeek(
    db: Tx,
    ownerUserId: string,
    isoYear: number,
    isoWeek: number,
  ) {
    return db.planWeek.findUnique({
      where: { ownerUserId_isoYear_isoWeek: { ownerUserId, isoYear, isoWeek } },
      select: { id: true },
    });
  }

  private async write<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.prisma.$transaction(fn);
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new ConflictException(
            "This week already has a meal with that name",
          );
        }
        if (isDeadlock(err) && attempt < DEADLOCK_RETRIES) continue;
        throw err;
      }
    }
  }
}

export function assertWeek(isoYear: number, isoWeek: number): void {
  if (!isValidIsoWeek(isoYear, isoWeek)) {
    throw new BadRequestException(`${isoYear}-W${isoWeek} is not an ISO week`);
  }
}

function buildView(
  materialized: boolean,
  isoYear: number,
  isoWeek: number,
  slots: WeekSlotView[],
  entries: ReturnType<typeof toEntryView>[],
): WeekView {
  const days = weekDays(isoYear, isoWeek);
  return {
    materialized,
    isoYear,
    isoWeek,
    weekStart: formatDay(mondayOf(isoYear, isoWeek)),
    from: days[0]!,
    to: days[6]!,
    days,
    slots,
    entries,
    totals: weekTotals(slots, entries),
  };
}

function names(name: string) {
  return { name: cleanName(name), nameNormalized: normalizeName(name) };
}

/** The ISO week and weekday (1 = Monday) of a calendar day; a 400 for anything else. */
export function dayOf(date: string): {
  isoYear: number;
  isoWeek: number;
  day: number;
} {
  try {
    const d = toDateOnly(date);
    if (formatDay(d) !== date) throw new RangeError();
    const week = isoWeekOf(d);
    if (!isValidIsoWeek(week.isoYear, week.isoWeek)) throw new RangeError();
    return { ...week, day: isoDayOfWeek(d) };
  } catch {
    throw new BadRequestException("date must be a real day as YYYY-MM-DD");
  }
}
