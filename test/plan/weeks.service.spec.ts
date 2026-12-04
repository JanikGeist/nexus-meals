import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import type { PrismaService } from "../../src/prisma/prisma.service";
import type { SlotsService } from "../../src/settings/slots.service";
import { WeeksService } from "../../src/plan/weeks.service";

const OWNER = "sub-owner";
const WEEK = "week-1";
const S1 = "11111111-1111-4111-8111-111111111111";
const S2 = "22222222-2222-4222-8222-222222222222";

const TEMPLATES = {
  slots: [
    { id: "t1", name: "Breakfast", kcalTarget: 500, position: 0 },
    { id: "t2", name: "Lunch", kcalTarget: 800, position: 1 },
  ],
  dayTargetKcal: 1300,
};

const p2002 = () =>
  new Prisma.PrismaClientKnownRequestError("dup", {
    code: "P2002",
    clientVersion: "5",
  });

describe("WeeksService", () => {
  let prisma: DeepMockProxy<PrismaService>;
  let templates: DeepMockProxy<SlotsService>;
  let service: WeeksService;

  beforeEach(() => {
    prisma = mockDeep<PrismaService>();
    templates = mockDeep<SlotsService>();
    prisma.$transaction.mockImplementation(((fn: (tx: unknown) => unknown) =>
      fn(prisma)) as never);
    prisma.planWeekSlot.findMany.mockResolvedValue([]);
    prisma.planEntry.findMany.mockResolvedValue([]);
    templates.list.mockResolvedValue(TEMPLATES);
    service = new WeeksService(
      prisma as unknown as PrismaService,
      templates as unknown as SlotsService,
    );
  });

  describe("get", () => {
    it("shows an unedited week from the templates, without ids", async () => {
      prisma.planWeek.findUnique.mockResolvedValue(null);
      const view = await service.get(OWNER, 2026, 53);
      expect(view).toMatchObject({
        materialized: false,
        isoYear: 2026,
        isoWeek: 53,
        weekStart: "2026-12-28",
        from: "2026-12-28",
        to: "2027-01-03",
        entries: [],
      });
      expect(view.days[6]).toBe("2027-01-03");
      expect(view.slots).toEqual([
        { id: null, name: "Breakfast", kcalTarget: 500, position: 0 },
        { id: null, name: "Lunch", kcalTarget: 800, position: 1 },
      ]);
      expect(view.totals.days[0]).toEqual({
        kcal: 0,
        target: 1300,
        status: "EMPTY",
      });
    });

    it("shows a materialized week's own slots", async () => {
      prisma.planWeek.findUnique.mockResolvedValue({ id: WEEK } as never);
      prisma.planWeekSlot.findMany.mockResolvedValue([
        { id: S1, name: "Brunch", kcalTarget: 900, position: 0 },
      ] as never);
      const view = await service.get(OWNER, 2026, 41);
      expect(view.materialized).toBe(true);
      expect(view.slots).toEqual([
        { id: S1, name: "Brunch", kcalTarget: 900, position: 0 },
      ]);
      expect(templates.list).not.toHaveBeenCalled();
      expect(prisma.planWeek.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            ownerUserId_isoYear_isoWeek: {
              ownerUserId: OWNER,
              isoYear: 2026,
              isoWeek: 41,
            },
          },
        }),
      );
    });

    it("refuses a week that doesn't exist", async () => {
      await expect(service.get(OWNER, 2027, 53)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  describe("materialize", () => {
    it("copies the templates into the week's own slots", async () => {
      prisma.planWeek.findUnique.mockResolvedValueOnce(null);
      prisma.planWeek.create.mockResolvedValue({ id: WEEK } as never);
      await service.materialize(OWNER, 2026, 41);
      expect(prisma.planWeek.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            ownerUserId: OWNER,
            isoYear: 2026,
            isoWeek: 41,
            weekStart: new Date("2026-10-05T00:00:00.000Z"),
            slots: {
              create: [
                {
                  name: "Breakfast",
                  nameNormalized: "breakfast",
                  kcalTarget: 500,
                  position: 0,
                },
                {
                  name: "Lunch",
                  nameNormalized: "lunch",
                  kcalTarget: 800,
                  position: 1,
                },
              ],
            },
          },
        }),
      );
    });

    it("returns an existing week as it is", async () => {
      prisma.planWeek.findUnique.mockResolvedValue({ id: WEEK } as never);
      await service.materialize(OWNER, 2026, 41);
      expect(prisma.planWeek.create).not.toHaveBeenCalled();
      expect(templates.list).not.toHaveBeenCalled();
    });

    it("re-reads the week when a parallel request created it first", async () => {
      prisma.planWeek.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValue({ id: WEEK } as never);
      prisma.planWeek.create.mockRejectedValue(p2002());
      await expect(service.ensureWeek(OWNER, 2026, 41)).resolves.toBe(WEEK);
    });

    it("is a 409 NO_SLOTS without templates", async () => {
      prisma.planWeek.findUnique.mockResolvedValue(null);
      templates.list.mockResolvedValue({ slots: [], dayTargetKcal: 0 });
      const err = await service
        .materialize(OWNER, 2026, 41)
        .catch((e: unknown) => e);
      expect((err as ConflictException).getStatus()).toBe(409);
      expect((err as ConflictException).getResponse()).toMatchObject({
        type: "https://nexusofconstructs.de/problems/no-slots",
      });
    });
  });

  describe("week slots", () => {
    beforeEach(() => {
      prisma.planWeek.findUnique.mockResolvedValue({ id: WEEK } as never);
    });

    it("adds a slot at the end under the week lock", async () => {
      prisma.planWeekSlot.count.mockResolvedValue(3);
      prisma.planWeekSlot.create.mockResolvedValue({} as never);
      await service.addSlot(OWNER, 2026, 41, {
        name: "Snack",
        kcalTarget: 200,
      });
      expect(prisma.$queryRaw).toHaveBeenCalled();
      expect(prisma.planWeekSlot.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            weekId: WEEK,
            name: "Snack",
            nameNormalized: "snack",
            kcalTarget: 200,
            position: 3,
          },
        }),
      );
    });

    it("refuses a 9th slot", async () => {
      prisma.planWeekSlot.count.mockResolvedValue(8);
      const err = await service
        .addSlot(OWNER, 2026, 41, { name: "Ninth", kcalTarget: 1 })
        .catch((e: unknown) => e);
      expect((err as BadRequestException).getResponse()).toMatchObject({
        type: "https://nexusofconstructs.de/problems/slot-limit",
      });
    });

    it("updates only the caller's week slots", async () => {
      prisma.planWeekSlot.findFirst.mockResolvedValue(null);
      await expect(
        service.updateSlot(OWNER, S1, { kcalTarget: 1 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.planWeekSlot.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: S1, week: { ownerUserId: OWNER } },
        }),
      );
    });

    it("asks before deleting a slot with entries", async () => {
      prisma.planWeekSlot.findFirst.mockResolvedValue({
        id: S1,
        weekId: WEEK,
      } as never);
      prisma.planEntry.count.mockResolvedValue(2);
      const err = await service
        .deleteSlot(OWNER, S1, false)
        .catch((e: unknown) => e);
      expect((err as ConflictException).getResponse()).toMatchObject({
        type: "https://nexusofconstructs.de/problems/slot-has-entries",
        entries: 2,
      });
      expect(prisma.planWeekSlot.delete).not.toHaveBeenCalled();
    });

    it("force-deletes a slot with entries and compacts positions", async () => {
      prisma.planWeekSlot.findFirst.mockResolvedValue({
        id: S1,
        weekId: WEEK,
      } as never);
      prisma.planEntry.count.mockResolvedValue(2);
      prisma.planWeekSlot.findMany.mockResolvedValue([{ id: S2 }] as never);
      await service.deleteSlot(OWNER, S1, true);
      expect(prisma.planWeekSlot.delete).toHaveBeenCalledWith({
        where: { id: S1 },
      });
      expect(prisma.planWeekSlot.update).toHaveBeenCalledWith({
        where: { id: S2 },
        data: { position: 0 },
      });
    });

    it("reorders only with exactly the week's slot ids", async () => {
      prisma.planWeekSlot.findMany.mockResolvedValueOnce([
        { id: S1 },
        { id: S2 },
      ] as never);
      await expect(
        service.reorderSlots(OWNER, 2026, 41, [S1]),
      ).rejects.toBeInstanceOf(BadRequestException);

      prisma.planWeekSlot.findMany.mockResolvedValueOnce([
        { id: S1 },
        { id: S2 },
      ] as never);
      await service.reorderSlots(OWNER, 2026, 41, [S2, S1]);
      expect(prisma.planWeekSlot.update.mock.calls).toEqual([
        [{ where: { id: S2 }, data: { position: 0 } }],
        [{ where: { id: S1 }, data: { position: 1 } }],
      ]);
    });

    it("can't reorder a week that has no own slots", async () => {
      prisma.planWeek.findUnique.mockResolvedValue(null);
      await expect(
        service.reorderSlots(OWNER, 2026, 41, [S1]),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe("clear", () => {
    it("clears one day of the week", async () => {
      prisma.planWeek.findUnique.mockResolvedValue({ id: WEEK } as never);
      prisma.planEntry.deleteMany.mockResolvedValue({ count: 3 });
      await expect(service.clear(OWNER, 2026, 41, 2)).resolves.toEqual({
        removed: 3,
      });
      expect(prisma.planEntry.deleteMany).toHaveBeenCalledWith({
        where: { weekSlot: { weekId: WEEK }, day: 2 },
      });
    });

    it("clears the whole week", async () => {
      prisma.planWeek.findUnique.mockResolvedValue({ id: WEEK } as never);
      prisma.planEntry.deleteMany.mockResolvedValue({ count: 9 });
      await service.clear(OWNER, 2026, 41, undefined);
      expect(prisma.planEntry.deleteMany).toHaveBeenCalledWith({
        where: { weekSlot: { weekId: WEEK } },
      });
    });

    it("has nothing to clear in an unedited week", async () => {
      prisma.planWeek.findUnique.mockResolvedValue(null);
      await expect(service.clear(OWNER, 2026, 41, 1)).resolves.toEqual({
        removed: 0,
      });
      expect(prisma.planEntry.deleteMany).not.toHaveBeenCalled();
    });
  });
});
