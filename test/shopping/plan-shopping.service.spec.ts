import { BadRequestException, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import type { PrismaService } from "../../src/prisma/prisma.service";
import {
  PlanShoppingService,
  dayLabels,
} from "../../src/shopping/plan-shopping.service";

const OWNER = "sub-owner";
const LIST = "list-1";
const SOUP = "11111111-1111-4111-8111-111111111111";
const BEEF = "beef";
const ONION = "onion";
const SALT = "salt";
const E1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const E2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const D = (v: string | number) => new Prisma.Decimal(v);

// The soup makes 2 portions: 250 g beef, 1 onion, salt without amount.
const soup = {
  id: SOUP,
  title: "Soup",
  basePortions: 2,
  lines: [
    { ingredientId: BEEF, amount: D(250), unit: "G" },
    { ingredientId: ONION, amount: D(1), unit: "PIECE" },
    { ingredientId: SALT, amount: null, unit: null },
  ],
};

describe("PlanShoppingService", () => {
  let prisma: DeepMockProxy<PrismaService>;
  let service: PlanShoppingService;

  beforeEach(() => {
    prisma = mockDeep<PrismaService>();
    prisma.$transaction.mockImplementation(((fn: (tx: unknown) => unknown) =>
      fn(prisma)) as never);
    prisma.shoppingList.findUnique.mockResolvedValue({ id: LIST } as never);
    prisma.shoppingLine.findMany.mockResolvedValue([]);
    let n = 0;
    prisma.shoppingLine.create.mockImplementation((() =>
      Promise.resolve({ id: `line-${++n}` })) as never);
    service = new PlanShoppingService(prisma as unknown as PrismaService);
  });

  it("labels days in week order", () => {
    expect(dayLabels([3, 1, 3])).toBe("Mon, Wed");
  });

  describe("candidates", () => {
    it("sums planned portions per recipe, notes what was added and groups one-offs by name", async () => {
      prisma.planEntry.findMany.mockResolvedValue([
        {
          id: E1,
          day: 1,
          portions: 1,
          addedToShoppingAt: null,
          oneOffName: null,
          recipe: soup,
        },
        {
          id: E2,
          day: 3,
          portions: 2,
          addedToShoppingAt: new Date(),
          oneOffName: null,
          recipe: soup,
        },
        {
          id: "x",
          day: 2,
          portions: null,
          addedToShoppingAt: null,
          oneOffName: "Apple",
          recipe: null,
        },
        {
          id: "y",
          day: 4,
          portions: null,
          addedToShoppingAt: new Date(),
          oneOffName: " apple ",
          recipe: null,
        },
        {
          id: "z",
          day: 4,
          portions: null,
          addedToShoppingAt: null,
          oneOffName: "Coffee",
          recipe: null,
        },
      ] as never);
      const r = await service.candidates(OWNER, {
        isoYear: 2026,
        isoWeek: 41,
        days: [1, 2, 3],
      });
      expect(r).toEqual({
        recipes: [
          {
            recipeId: SOUP,
            title: "Soup",
            basePortions: 2,
            plannedPortions: 3,
            entryIds: [E1, E2],
            alreadyAddedEntryIds: [E2],
            days: "Mon, Wed",
          },
        ],
        oneOffs: [
          {
            name: "Apple",
            count: 2,
            entryIds: ["x", "y"],
            alreadyAddedEntryIds: ["y"],
            days: "Tue, Thu",
          },
          {
            name: "Coffee",
            count: 1,
            entryIds: ["z"],
            alreadyAddedEntryIds: [],
            days: "Thu",
          },
        ],
      });
      expect(prisma.planEntry.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            day: { in: [1, 2, 3] },
            weekSlot: {
              week: { ownerUserId: OWNER, isoYear: 2026, isoWeek: 41 },
            },
          },
        }),
      );
    });

    it("refuses a week that doesn't exist", async () => {
      await expect(
        service.candidates(OWNER, { isoYear: 2027, isoWeek: 53, days: [1] }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe("addFromPlan", () => {
    const entries = (...ids: string[]) =>
      prisma.planEntry.findMany.mockResolvedValue(
        ids.map((id, i) => ({ id, day: i + 1, recipe: soup })) as never,
      );

    it("acceptance: soup planned once, adjusted to 2 portions → 250 g beef", async () => {
      entries(E1);
      const r = await service.addFromPlan(OWNER, {
        entryIds: [E1],
        portions: [{ recipeId: SOUP, portions: 2 }],
      });
      expect(prisma.shoppingLine.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            listId: LIST,
            ingredientId: BEEF,
            dimensionKey: "MASS",
            quantity: D(250),
          },
        }),
      );
      expect(prisma.shoppingLineSource.create).toHaveBeenCalledWith({
        data: {
          lineId: "line-1",
          kind: "PLAN",
          recipeTitle: "Soup",
          portions: 2,
          days: "Mon",
          quantity: D(250),
          unit: "G",
        },
      });
      expect(r).toEqual({ linesAdded: 3, linesMerged: 0 });
      expect(prisma.planEntry.updateMany).toHaveBeenCalledWith({
        where: { id: { in: [E1] } },
        data: { addedToShoppingAt: expect.any(Date) },
      });
      expect(prisma.$queryRaw).toHaveBeenCalled(); // list lock
    });

    it("scales by portions / base portions: 1 portion → 125 g, 0.5 onion", async () => {
      entries(E1);
      await service.addFromPlan(OWNER, {
        entryIds: [E1],
        portions: [{ recipeId: SOUP, portions: 1 }],
      });
      const created = prisma.shoppingLine.create.mock.calls.map(
        (c) => (c[0] as { data: unknown }).data,
      );
      expect(created).toEqual([
        {
          listId: LIST,
          ingredientId: BEEF,
          dimensionKey: "MASS",
          quantity: D(125),
        },
        {
          listId: LIST,
          ingredientId: ONION,
          dimensionKey: "PIECE",
          quantity: D("0.5"),
        },
        {
          listId: LIST,
          ingredientId: SALT,
          dimensionKey: "NONE",
          quantity: null,
        },
      ]);
    });

    it("merges into existing unticked lines", async () => {
      entries(E1);
      prisma.shoppingLine.findMany.mockResolvedValue([
        {
          id: "old",
          ingredientId: BEEF,
          dimensionKey: "MASS",
          quantity: D(100),
          ticked: false,
          createdAt: new Date(),
        },
      ] as never);
      const r = await service.addFromPlan(OWNER, {
        entryIds: [E1],
        portions: [{ recipeId: SOUP, portions: 2 }],
      });
      expect(prisma.shoppingLine.update).toHaveBeenCalledWith({
        where: { id: "old" },
        data: { dimensionKey: "MASS", quantity: D(350) },
      });
      expect(r).toEqual({ linesAdded: 2, linesMerged: 1 });
    });

    it("0 portions adds nothing but marks the entries", async () => {
      entries(E1, E2);
      const r = await service.addFromPlan(OWNER, {
        entryIds: [E1, E2],
        portions: [{ recipeId: SOUP, portions: 0 }],
      });
      expect(r).toEqual({ linesAdded: 0, linesMerged: 0 });
      expect(prisma.shoppingLine.create).not.toHaveBeenCalled();
      expect(prisma.planEntry.updateMany).toHaveBeenCalledWith({
        where: { id: { in: [E1, E2] } },
        data: { addedToShoppingAt: expect.any(Date) },
      });
    });

    it("404s entries that aren't the caller's", async () => {
      entries(E1); // E2 not found for this owner
      await expect(
        service.addFromPlan(OWNER, {
          entryIds: [E1, E2],
          portions: [{ recipeId: SOUP, portions: 1 }],
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.planEntry.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: { in: [E1, E2] },
            weekSlot: { week: { ownerUserId: OWNER } },
          },
        }),
      );
    });

    it.each([
      ["a recipe without portions", []],
      [
        "portions for a recipe not among the entries",
        [
          { recipeId: SOUP, portions: 1 },
          { recipeId: E2, portions: 1 },
        ],
      ],
      [
        "a recipe twice",
        [
          { recipeId: SOUP, portions: 1 },
          { recipeId: SOUP, portions: 2 },
        ],
      ],
    ])("refuses %s", async (_label, portions) => {
      entries(E1);
      await expect(
        service.addFromPlan(OWNER, { entryIds: [E1], portions }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it("adds one-offs as custom lines, one per name with a count", async () => {
      prisma.planEntry.findMany.mockResolvedValue([
        { id: "x", day: 1, oneOffName: "Apple", recipe: null },
        { id: "y", day: 3, oneOffName: "apple", recipe: null },
        { id: "z", day: 2, oneOffName: "Coffee", recipe: null },
      ] as never);
      const r = await service.addFromPlan(OWNER, {
        entryIds: ["x", "y", "z"],
        portions: [],
      });
      expect(r).toEqual({ linesAdded: 2, linesMerged: 0 });
      expect(
        prisma.shoppingLine.create.mock.calls.map(
          (c) => (c[0] as { data: unknown }).data,
        ),
      ).toEqual([
        {
          listId: LIST,
          text: "Apple (2×)",
          sources: {
            create: { kind: "PLAN", recipeTitle: "Apple", days: "Mon, Wed" },
          },
        },
        {
          listId: LIST,
          text: "Coffee",
          sources: {
            create: { kind: "PLAN", recipeTitle: "Coffee", days: "Tue" },
          },
        },
      ]);
      expect(prisma.planEntry.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ["x", "y", "z"] } },
        data: { addedToShoppingAt: expect.any(Date) },
      });
    });

    it("adds recipes and one-offs together", async () => {
      prisma.planEntry.findMany.mockResolvedValue([
        { id: E1, day: 1, oneOffName: null, recipe: soup },
        { id: "x", day: 1, oneOffName: "Apple", recipe: null },
      ] as never);
      const r = await service.addFromPlan(OWNER, {
        entryIds: [E1, "x"],
        portions: [{ recipeId: SOUP, portions: 2 }],
      });
      expect(r).toEqual({ linesAdded: 4, linesMerged: 0 });
    });
  });
});
