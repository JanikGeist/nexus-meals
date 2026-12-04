import { BadRequestException, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import type { IngredientsService } from "../../src/ingredients/ingredients.service";
import type { PrismaService } from "../../src/prisma/prisma.service";
import { ShoppingService, toView } from "../../src/shopping/shopping.service";

const OWNER = "sub-owner";
const LIST = "list-1";
const ONION = "11111111-1111-4111-8111-111111111111";
const LINE = "22222222-2222-4222-8222-222222222222";
const D = (v: string | number) => new Prisma.Decimal(v);

const row = (over: Record<string, unknown> = {}) => ({
  id: LINE,
  ingredientId: ONION,
  dimensionKey: "MASS",
  quantity: D(300),
  text: null,
  ticked: false,
  createdAt: new Date(),
  ingredient: { names: [{ locale: "en", name: "Onion" }] },
  sources: [
    {
      kind: "OWN",
      recipeTitle: null,
      portions: null,
      days: null,
      quantity: D(300),
      unit: "G",
    },
  ],
  ...over,
});

describe("ShoppingService", () => {
  let prisma: DeepMockProxy<PrismaService>;
  let ingredients: DeepMockProxy<IngredientsService>;
  let service: ShoppingService;

  beforeEach(() => {
    prisma = mockDeep<PrismaService>();
    ingredients = mockDeep<IngredientsService>();
    prisma.$transaction.mockImplementation(((fn: (tx: unknown) => unknown) =>
      fn(prisma)) as never);
    prisma.shoppingList.findUnique.mockResolvedValue({ id: LIST } as never);
    prisma.shoppingLine.findMany.mockResolvedValue([]);
    prisma.shoppingLine.count.mockResolvedValue(0);
    prisma.shoppingLine.create.mockResolvedValue({ id: "new" } as never);
    prisma.shoppingLine.findUniqueOrThrow.mockResolvedValue(row() as never);
    service = new ShoppingService(
      prisma as unknown as PrismaService,
      ingredients as unknown as IngredientsService,
    );
  });

  describe("get", () => {
    it("sorts the caller's lines and counts ticked ones", async () => {
      prisma.shoppingLine.findMany.mockResolvedValue([
        row({ id: "t", ticked: true }),
        row({
          id: "z",
          ingredient: { names: [{ locale: "en", name: "Zucchini" }] },
        }),
        row({
          id: "a",
          ingredient: { names: [{ locale: "en", name: "Apple" }] },
        }),
      ] as never);
      const list = await service.get(OWNER);
      expect(list.lines.map((l) => l.id)).toEqual(["a", "z", "t"]);
      expect(list.counts).toEqual({ total: 3, ticked: 1 });
      expect(prisma.shoppingLine.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { list: { ownerUserId: OWNER } } }),
      );
    });
  });

  describe("addItem", () => {
    it("merges an ingredient item into the list under the lock", async () => {
      prisma.shoppingLine.findMany.mockResolvedValue([
        {
          id: "old",
          ingredientId: ONION,
          dimensionKey: "MASS",
          quantity: D(300),
          ticked: false,
          createdAt: new Date(),
        },
      ] as never);
      await service.addItem(OWNER, {
        ingredientId: ONION,
        amount: "0.2",
        unit: "KG",
      });
      expect(ingredients.assertUsableBy).toHaveBeenCalledWith(OWNER, [ONION]);
      expect(prisma.$queryRaw).toHaveBeenCalled();
      expect(prisma.shoppingLine.update).toHaveBeenCalledWith({
        where: { id: "old" },
        data: { dimensionKey: "MASS", quantity: D(500) },
      });
      expect(prisma.shoppingLineSource.createMany).toHaveBeenCalledWith({
        data: [{ lineId: "old", kind: "OWN", quantity: D("0.2"), unit: "KG" }],
      });
    });

    it("adds free text as its own line, under the lock", async () => {
      prisma.shoppingLine.findUniqueOrThrow.mockResolvedValue(
        row({
          ingredientId: null,
          ingredient: null,
          text: "Dish soap",
          dimensionKey: null,
          quantity: null,
        }) as never,
      );
      const view = await service.addItem(OWNER, { text: "Dish soap" });
      expect(view).toMatchObject({
        name: "Dish soap",
        quantity: null,
        isOwnItem: true,
      });
      expect(prisma.$queryRaw).toHaveBeenCalled();
      const created = prisma.shoppingLine.createMany.mock.calls[0]![0]!;
      expect(created.data).toEqual([
        expect.objectContaining({ listId: LIST, text: "Dish soap" }),
      ]);
      const lineId = (created.data as { id: string }[])[0]!.id;
      expect(prisma.shoppingLineSource.createMany).toHaveBeenCalledWith({
        data: [{ lineId, kind: "OWN" }],
      });
    });

    it("refuses a line beyond 500, free text or ingredient", async () => {
      prisma.shoppingLine.count.mockResolvedValue(500);
      ingredients.assertUsableBy.mockResolvedValue();
      for (const dto of [{ text: "x" }, { ingredientId: ONION }]) {
        const err = await service.addItem(OWNER, dto).catch((e: unknown) => e);
        expect((err as BadRequestException).getResponse()).toMatchObject({
          type: "https://nexusofconstructs.de/problems/shopping-line-limit",
        });
      }
      expect(prisma.shoppingLine.createMany).not.toHaveBeenCalled();
    });

    it("still merges into an existing line when the list is full", async () => {
      prisma.shoppingLine.count.mockResolvedValue(500);
      ingredients.assertUsableBy.mockResolvedValue();
      prisma.shoppingLine.findMany.mockResolvedValue([
        {
          id: "old",
          ingredientId: ONION,
          dimensionKey: "MASS",
          quantity: D(300),
          ticked: false,
          createdAt: new Date(),
        },
      ] as never);
      await service.addItem(OWNER, {
        ingredientId: ONION,
        amount: "0.2",
        unit: "KG",
      });
      expect(prisma.shoppingLine.createMany).not.toHaveBeenCalled();
      expect(prisma.shoppingLineSource.createMany).toHaveBeenCalled();
    });

    it.each([
      ["nothing", {}],
      ["both", { ingredientId: ONION, text: "x" }],
      ["an amount without a unit", { ingredientId: ONION, amount: "2" }],
      ["text with an amount", { text: "x", amount: "1", unit: "G" as const }],
    ])("refuses %s", async (_label, dto) => {
      await expect(service.addItem(OWNER, dto)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });

  describe("updateLine", () => {
    const owned = (over: Record<string, unknown> = {}) =>
      prisma.shoppingLine.findFirst.mockResolvedValue({
        id: LINE,
        listId: LIST,
        ingredientId: ONION,
        text: null,
        ticked: false,
        sources: [{ kind: "OWN" }],
        ...over,
      } as never);

    it("ticks a line", async () => {
      owned();
      await service.updateLine(OWNER, LINE, { ticked: true });
      expect(prisma.shoppingLine.update).toHaveBeenCalledWith({
        where: { id: LINE },
        data: { ticked: true, tickedAt: expect.any(Date) },
      });
      expect(prisma.shoppingLine.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: LINE, list: { ownerUserId: OWNER } },
        }),
      );
    });

    it("re-adds an own item with a new amount, so it merges by the rules", async () => {
      owned();
      await service.updateLine(OWNER, LINE, { amount: "2", unit: "PIECE" });
      expect(prisma.shoppingLine.delete).toHaveBeenCalledWith({
        where: { id: LINE },
      });
      expect(prisma.shoppingLine.createMany).toHaveBeenCalledWith({
        data: [
          {
            id: expect.any(String),
            listId: LIST,
            ingredientId: ONION,
            dimensionKey: "PIECE",
            quantity: D(2),
            createdAt: expect.any(Date),
          },
        ],
      });
    });

    it("won't change the amount of a line with planned meals", async () => {
      owned({ sources: [{ kind: "OWN" }, { kind: "PLAN" }] });
      await expect(
        service.updateLine(OWNER, LINE, { amount: "2", unit: "G" }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it("only free-text lines have text", async () => {
      owned();
      await expect(
        service.updateLine(OWNER, LINE, { text: "x" }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it("404s someone else's line", async () => {
      prisma.shoppingLine.findFirst.mockResolvedValue(null);
      await expect(
        service.updateLine(OWNER, LINE, { ticked: true }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.deleteLine(OWNER, LINE)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe("remove ticked / clear", () => {
    it("removes only ticked lines of the caller's list", async () => {
      prisma.shoppingLine.deleteMany.mockResolvedValue({ count: 3 });
      await expect(service.removeTicked(OWNER)).resolves.toEqual({
        removed: 3,
      });
      expect(prisma.shoppingLine.deleteMany).toHaveBeenCalledWith({
        where: { listId: LIST, ticked: true },
      });
    });

    it("removes the ticked lines only when their number is the expected one", async () => {
      prisma.shoppingLine.count.mockResolvedValue(2);
      prisma.shoppingLine.deleteMany.mockResolvedValue({ count: 2 });
      await expect(service.removeTickedExpecting(OWNER, 2)).resolves.toEqual({
        removed: 2,
      });
      expect(prisma.shoppingLine.deleteMany).toHaveBeenCalledWith({
        where: { listId: LIST, ticked: true },
      });
    });

    it("409s and removes nothing when more or fewer lines are ticked", async () => {
      prisma.shoppingLine.deleteMany.mockClear();
      prisma.shoppingLine.count.mockResolvedValue(3);
      await expect(
        service.removeTickedExpecting(OWNER, 2),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        service.removeTickedExpecting(OWNER, 5),
      ).rejects.toMatchObject({ status: 409 });
      expect(prisma.shoppingLine.deleteMany).not.toHaveBeenCalled();
    });

    it("clears every line", async () => {
      prisma.shoppingLine.deleteMany.mockResolvedValue({ count: 7 });
      await expect(service.clear(OWNER)).resolves.toEqual({ removed: 7 });
      expect(prisma.shoppingLine.deleteMany).toHaveBeenCalledWith({
        where: { listId: LIST },
      });
    });

    it("has nothing to remove without a list", async () => {
      prisma.shoppingList.findUnique.mockResolvedValue(null);
      await expect(service.clear(OWNER)).resolves.toEqual({ removed: 0 });
      expect(prisma.shoppingLine.deleteMany).not.toHaveBeenCalled();
    });
  });

  it("toView shows display quantity, exact amount and sources", () => {
    expect(toView(row({ quantity: D(1250) }) as never)).toMatchObject({
      name: "Onion",
      quantity: "1.25",
      unit: "KG",
      exactQuantity: "1250",
      isOwnItem: true,
      sources: [{ kind: "OWN", quantity: "300", unit: "G" }],
    });
    expect(
      toView(
        row({
          sources: [
            {
              kind: "PLAN",
              recipeTitle: "Soup",
              portions: 2,
              days: "Mon",
              quantity: D(1),
              unit: "PIECE",
            },
          ],
        }) as never,
      ).isOwnItem,
    ).toBe(false);
  });
});
