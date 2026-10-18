import { BadRequestException, NotFoundException } from "@nestjs/common";
import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import type { PrismaService } from "../../src/prisma/prisma.service";
import { EntriesService } from "../../src/plan/entries.service";

const OWNER = "sub-owner";
const WEEK = "week-1";
const SLOT = "11111111-1111-4111-8111-111111111111";
const SLOT2 = "22222222-2222-4222-8222-222222222222";
const RECIPE = "33333333-3333-4333-8333-333333333333";
const ENTRY = "44444444-4444-4444-8444-444444444444";

const row = (overrides: Record<string, unknown> = {}) => ({
  id: ENTRY,
  weekSlotId: SLOT,
  day: 1,
  position: 0,
  recipeId: RECIPE,
  portions: 2,
  oneOffName: null,
  oneOffKcal: null,
  recipe: { title: "Soup", kcalPerPortion: 300 },
  ...overrides,
});

describe("EntriesService", () => {
  let prisma: DeepMockProxy<PrismaService>;
  let service: EntriesService;

  beforeEach(() => {
    prisma = mockDeep<PrismaService>();
    prisma.$transaction.mockImplementation(((fn: (tx: unknown) => unknown) =>
      fn(prisma)) as never);
    prisma.planWeekSlot.findFirst.mockResolvedValue({
      id: SLOT,
      weekId: WEEK,
      kcalTarget: 800,
    } as never);
    prisma.recipe.findFirst.mockResolvedValue({ id: RECIPE } as never);
    prisma.planEntry.create.mockResolvedValue(row() as never);
    service = new EntriesService(prisma as unknown as PrismaService);
  });

  describe("create", () => {
    it("appends a recipe entry to its cell", async () => {
      prisma.planEntry.count.mockResolvedValue(2);
      const view = await service.create(OWNER, {
        weekSlotId: SLOT,
        day: 1,
        recipeId: RECIPE,
        portions: 2,
      });
      expect(prisma.planEntry.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            weekSlotId: SLOT,
            day: 1,
            position: 2,
            recipeId: RECIPE,
            portions: 2,
          },
        }),
      );
      expect(view).toMatchObject({ kind: "RECIPE", kcal: 600 });
      expect(prisma.recipe.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: RECIPE, ownerUserId: OWNER } }),
      );
    });

    it("creates a one-off", async () => {
      prisma.planEntry.count.mockResolvedValue(0);
      prisma.planEntry.create.mockResolvedValue(
        row({
          recipeId: null,
          portions: null,
          oneOffName: "Apple",
          oneOffKcal: 80,
          recipe: null,
        }) as never,
      );
      const view = await service.create(OWNER, {
        weekSlotId: SLOT,
        day: 4,
        oneOffName: "Apple",
        oneOffKcal: 80,
      });
      expect(view).toMatchObject({ kind: "ONE_OFF", title: "Apple", kcal: 80 });
      expect(prisma.recipe.findFirst).not.toHaveBeenCalled();
    });

    it.each([
      ["nothing", {}],
      [
        "both kinds",
        { recipeId: RECIPE, portions: 1, oneOffName: "A", oneOffKcal: 1 },
      ],
      ["a recipe without portions", { recipeId: RECIPE }],
      ["portions without a recipe", { portions: 2 }],
      ["a one-off without kcal", { oneOffName: "Apple" }],
    ])("refuses %s", async (_label, fields) => {
      await expect(
        service.create(OWNER, { weekSlotId: SLOT, day: 1, ...fields }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.planEntry.create).not.toHaveBeenCalled();
    });

    it("refuses a 21st entry in one cell", async () => {
      prisma.planEntry.count.mockResolvedValue(20);
      const err = await service
        .create(OWNER, {
          weekSlotId: SLOT,
          day: 1,
          recipeId: RECIPE,
          portions: 1,
        })
        .catch((e: unknown) => e);
      expect((err as BadRequestException).getResponse()).toMatchObject({
        status: 400,
        type: "https://nexusofconstructs.de/problems/entry-limit",
      });
      expect(prisma.planEntry.create).not.toHaveBeenCalled();
    });

    it("404s another user's recipe", async () => {
      prisma.recipe.findFirst.mockResolvedValue(null);
      await expect(
        service.create(OWNER, {
          weekSlotId: SLOT,
          day: 1,
          recipeId: RECIPE,
          portions: 1,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.planEntry.create).not.toHaveBeenCalled();
    });

    it("404s another user's slot", async () => {
      prisma.planWeekSlot.findFirst.mockResolvedValue(null);
      await expect(
        service.create(OWNER, {
          weekSlotId: SLOT,
          day: 1,
          oneOffName: "A",
          oneOffKcal: 1,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.planWeekSlot.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: SLOT, week: { ownerUserId: OWNER } },
        }),
      );
    });
  });

  describe("update", () => {
    const owned = (overrides: Record<string, unknown> = {}) =>
      prisma.planEntry.findFirst.mockResolvedValue({
        id: ENTRY,
        weekSlotId: SLOT,
        day: 1,
        recipeId: RECIPE,
        weekSlot: { weekId: WEEK },
        ...overrides,
      } as never);

    beforeEach(() => {
      prisma.planEntry.findUniqueOrThrow.mockResolvedValue(row() as never);
    });

    it("changes the portions of a recipe entry", async () => {
      owned();
      await service.update(OWNER, ENTRY, { portions: 3 });
      expect(prisma.planEntry.update).toHaveBeenCalledWith({
        where: { id: ENTRY },
        data: { portions: 3 },
      });
      expect(prisma.planEntry.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: ENTRY, weekSlot: { week: { ownerUserId: OWNER } } },
        }),
      );
    });

    it("refuses one-off fields on a recipe entry and portions on a one-off", async () => {
      owned();
      await expect(
        service.update(OWNER, ENTRY, { oneOffKcal: 5 }),
      ).rejects.toBeInstanceOf(BadRequestException);
      owned({ recipeId: null });
      await expect(
        service.update(OWNER, ENTRY, { portions: 2 }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it("renames a converted one-off without re-checking its kcal", async () => {
      owned({ recipeId: null });
      await service.update(OWNER, ENTRY, { oneOffName: "Old soup" });
      expect(prisma.planEntry.update).toHaveBeenCalledWith({
        where: { id: ENTRY },
        data: { oneOffName: "Old soup" },
      });
    });

    it("moves to another slot and day, and compacts the old cell", async () => {
      owned();
      prisma.planWeekSlot.findFirst.mockResolvedValue({
        id: SLOT2,
        weekId: WEEK,
      } as never);
      prisma.planEntry.findMany
        .mockResolvedValueOnce([{ id: "a" }, { id: "b" }] as never) // target cell
        .mockResolvedValueOnce([{ id: "c" }] as never); // old cell after the move
      await service.update(OWNER, ENTRY, {
        weekSlotId: SLOT2,
        day: 3,
        position: 1,
      });
      expect(prisma.planEntry.update.mock.calls.slice(1)).toEqual([
        [
          {
            where: { id: "a" },
            data: { position: 0, weekSlotId: SLOT2, day: 3 },
          },
        ],
        [
          {
            where: { id: ENTRY },
            data: { position: 1, weekSlotId: SLOT2, day: 3 },
          },
        ],
        [
          {
            where: { id: "b" },
            data: { position: 2, weekSlotId: SLOT2, day: 3 },
          },
        ],
        [{ where: { id: "c" }, data: { position: 0 } }],
      ]);
    });

    it("refuses a move into a full cell, but reorders within one", async () => {
      owned();
      prisma.planWeekSlot.findFirst.mockResolvedValue({
        id: SLOT2,
        weekId: WEEK,
      } as never);
      const full = Array.from({ length: 20 }, (_, i) => ({ id: `e${i}` }));
      prisma.planEntry.findMany.mockResolvedValueOnce(full as never);
      const err = await service
        .update(OWNER, ENTRY, { weekSlotId: SLOT2, day: 3 })
        .catch((e: unknown) => e);
      expect((err as BadRequestException).getResponse()).toMatchObject({
        type: "https://nexusofconstructs.de/problems/entry-limit",
      });

      owned();
      prisma.planEntry.findMany.mockResolvedValueOnce([
        ...full.slice(1),
        { id: ENTRY },
      ] as never);
      prisma.planEntry.findUniqueOrThrow.mockResolvedValue(row() as never);
      await expect(
        service.update(OWNER, ENTRY, { position: 0 }),
      ).resolves.toBeDefined();
    });

    it("refuses a move into another week", async () => {
      owned();
      prisma.planWeekSlot.findFirst.mockResolvedValue({
        id: SLOT2,
        weekId: "other-week",
      } as never);
      await expect(
        service.update(OWNER, ENTRY, { weekSlotId: SLOT2 }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it("404s a move into someone else's slot", async () => {
      owned();
      prisma.planWeekSlot.findFirst.mockResolvedValue(null);
      await expect(
        service.update(OWNER, ENTRY, { weekSlotId: SLOT2 }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it("404s someone else's entry", async () => {
      prisma.planEntry.findFirst.mockResolvedValue(null);
      await expect(
        service.update(OWNER, ENTRY, { portions: 1 }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe("delete", () => {
    it("deletes and compacts the cell", async () => {
      prisma.planEntry.findFirst.mockResolvedValue({
        id: ENTRY,
        weekSlotId: SLOT,
        day: 2,
        recipeId: null,
        weekSlot: { weekId: WEEK },
      } as never);
      prisma.planEntry.findMany.mockResolvedValue([{ id: "z" }] as never);
      await service.delete(OWNER, ENTRY);
      expect(prisma.planEntry.delete).toHaveBeenCalledWith({
        where: { id: ENTRY },
      });
      expect(prisma.planEntry.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { weekSlotId: SLOT, day: 2 } }),
      );
      expect(prisma.planEntry.update).toHaveBeenCalledWith({
        where: { id: "z" },
        data: { position: 0 },
      });
    });
  });
});
