import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import type { PrismaService } from "../../src/prisma/prisma.service";
import { isDeadlock } from "../../src/common/prisma-errors";
import { SlotsService } from "../../src/settings/slots.service";

const OWNER = "sub-owner";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const known = (code: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError("boom", {
    code,
    clientVersion: "5",
    meta,
  });

describe("SlotsService", () => {
  let prisma: DeepMockProxy<PrismaService>;
  let service: SlotsService;

  beforeEach(() => {
    prisma = mockDeep<PrismaService>();
    prisma.$transaction.mockImplementation(((fn: (tx: unknown) => unknown) =>
      fn(prisma)) as never);
    service = new SlotsService(prisma as unknown as PrismaService);
  });

  /** The ids the row lock returns, in position order. */
  const locked = (...ids: string[]) =>
    prisma.$queryRaw.mockResolvedValue(ids.map((id) => ({ id })) as never);

  describe("list", () => {
    it("returns the slots in order with the day's total", async () => {
      prisma.mealSlotTemplate.findMany.mockResolvedValue([
        { id: A, name: "Breakfast", kcalTarget: 500, position: 0 },
        { id: B, name: "Lunch", kcalTarget: 800, position: 1 },
        { id: C, name: "Dinner", kcalTarget: 700, position: 2 },
      ] as never);
      const list = await service.list(OWNER);
      expect(list.dayTargetKcal).toBe(2000);
      expect(list.slots.map((s) => s.name)).toEqual([
        "Breakfast",
        "Lunch",
        "Dinner",
      ]);
      expect(prisma.mealSlotTemplate.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { ownerUserId: OWNER } }),
      );
    });

    it("is empty for a new user", async () => {
      prisma.mealSlotTemplate.findMany.mockResolvedValue([]);
      await expect(service.list(OWNER)).resolves.toEqual({
        slots: [],
        dayTargetKcal: 0,
      });
    });
  });

  describe("create", () => {
    it("appends after the locked rows with a cleaned, normalised name", async () => {
      locked(A, B);
      prisma.mealSlotTemplate.create.mockResolvedValue({} as never);
      await service.create(OWNER, { name: "  Late   Snack ", kcalTarget: 250 });
      expect(prisma.$queryRaw).toHaveBeenCalled();
      expect(prisma.mealSlotTemplate.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            ownerUserId: OWNER,
            name: "Late Snack",
            nameNormalized: "late snack",
            kcalTarget: 250,
            position: 2,
          },
        }),
      );
    });

    it("refuses a 9th slot with SLOT_LIMIT", async () => {
      locked(...Array.from({ length: 8 }, (_, i) => `id-${i}`));
      const err = await service
        .create(OWNER, { name: "Ninth", kcalTarget: 100 })
        .catch((e: unknown) => e);
      expect((err as BadRequestException).getStatus()).toBe(400);
      expect((err as BadRequestException).getResponse()).toMatchObject({
        type: "https://nexusofconstructs.de/problems/slot-limit",
      });
      expect(prisma.mealSlotTemplate.create).not.toHaveBeenCalled();
    });

    it("allows the 8th slot", async () => {
      locked(...Array.from({ length: 7 }, (_, i) => `id-${i}`));
      prisma.mealSlotTemplate.create.mockResolvedValue({} as never);
      await service.create(OWNER, { name: "Eighth", kcalTarget: 100 });
      expect(prisma.mealSlotTemplate.create).toHaveBeenCalled();
    });

    it("turns a duplicate name (any case) into 409", async () => {
      locked(A);
      prisma.mealSlotTemplate.create.mockRejectedValue(known("P2002"));
      await expect(
        service.create(OWNER, { name: "BREAKFAST", kcalTarget: 1 }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it("runs a deadlocked first insert again", async () => {
      locked();
      prisma.mealSlotTemplate.create
        .mockRejectedValueOnce(known("P2034"))
        .mockResolvedValueOnce({ id: A } as never);
      await expect(
        service.create(OWNER, { name: "Lunch", kcalTarget: 800 }),
      ).resolves.toEqual({ id: A });
      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    });

    it("gives up after repeated deadlocks", async () => {
      locked();
      prisma.mealSlotTemplate.create.mockRejectedValue(known("P2034"));
      await expect(
        service.create(OWNER, { name: "Lunch", kcalTarget: 800 }),
      ).rejects.toMatchObject({ code: "P2034" });
      expect(prisma.$transaction).toHaveBeenCalledTimes(3);
    });
  });

  describe("update", () => {
    it("changes only the fields sent", async () => {
      prisma.mealSlotTemplate.findFirst.mockResolvedValue({ id: A } as never);
      prisma.mealSlotTemplate.update.mockResolvedValue({} as never);
      await service.update(OWNER, A, { kcalTarget: 600 });
      expect(prisma.mealSlotTemplate.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: A },
          data: { kcalTarget: 600 },
        }),
      );
      await service.update(OWNER, A, { name: "Brunch" });
      expect(prisma.mealSlotTemplate.update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: { name: "Brunch", nameNormalized: "brunch" },
        }),
      );
    });

    it("404s for someone else's slot", async () => {
      prisma.mealSlotTemplate.findFirst.mockResolvedValue(null);
      await expect(
        service.update(OWNER, A, { kcalTarget: 1 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.mealSlotTemplate.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: A, ownerUserId: OWNER } }),
      );
      expect(prisma.mealSlotTemplate.update).not.toHaveBeenCalled();
    });

    it("turns a rename onto another slot's name into 409", async () => {
      prisma.mealSlotTemplate.findFirst.mockResolvedValue({ id: A } as never);
      prisma.mealSlotTemplate.update.mockRejectedValue(known("P2002"));
      await expect(
        service.update(OWNER, A, { name: "lunch" }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe("delete", () => {
    it("deletes and compacts the remaining positions", async () => {
      locked(A, B, C);
      await service.delete(OWNER, B);
      expect(prisma.mealSlotTemplate.delete).toHaveBeenCalledWith({
        where: { id: B },
      });
      expect(prisma.mealSlotTemplate.update.mock.calls).toEqual([
        [{ where: { id: A }, data: { position: 0 } }],
        [{ where: { id: C }, data: { position: 1 } }],
      ]);
    });

    it("404s for a slot that isn't among the caller's", async () => {
      locked(A);
      await expect(service.delete(OWNER, B)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.mealSlotTemplate.delete).not.toHaveBeenCalled();
    });
  });

  describe("reorder", () => {
    it("writes the new positions", async () => {
      locked(A, B, C);
      prisma.mealSlotTemplate.findMany.mockResolvedValue([]);
      await service.reorder(OWNER, { ids: [C, A, B] });
      expect(prisma.mealSlotTemplate.update.mock.calls).toEqual([
        [{ where: { id: C }, data: { position: 0 } }],
        [{ where: { id: A }, data: { position: 1 } }],
        [{ where: { id: B }, data: { position: 2 } }],
      ]);
    });

    it.each([
      ["a missing slot", [A, B]],
      ["a foreign slot", [A, B, "dddddddd-dddd-4ddd-8ddd-dddddddddddd"]],
      ["an extra slot", [A, B, C, "dddddddd-dddd-4ddd-8ddd-dddddddddddd"]],
    ])("refuses %s", async (_label, ids) => {
      locked(A, B, C);
      await expect(service.reorder(OWNER, { ids })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.mealSlotTemplate.update).not.toHaveBeenCalled();
    });
  });

  describe("isDeadlock", () => {
    it("recognises Prisma's and MySQL's deadlock codes", () => {
      expect(isDeadlock(known("P2034"))).toBe(true);
      expect(isDeadlock(known("P2010", { code: "1213" }))).toBe(true);
      expect(isDeadlock(known("P2010", { code: "1205" }))).toBe(true);
      expect(isDeadlock(known("P2010", { code: "1062" }))).toBe(false);
      expect(isDeadlock(known("P2002"))).toBe(false);
      expect(isDeadlock(new Error("x"))).toBe(false);
    });
  });
});
