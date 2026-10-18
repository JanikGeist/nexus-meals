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
    prisma.shoppingLine.count.mockResolvedValue(0);
    service = new PlanShoppingService(prisma as unknown as PrismaService);
  });

  it("labels days in week order", () => {
    expect(dayLabels([3, 1, 3])).toBe("Mon, Wed");
  });

  describe("candidates", () => {
    it("sums planned portions per recipe and groups one-offs by name", async () => {
      prisma.planEntry.findMany.mockResolvedValue([
        {
          id: E1,
          day: 1,
          portions: 1,
          oneOffName: null,
          recipe: soup,
        },
        {
          id: E2,
          day: 3,
          portions: 2,
          oneOffName: null,
          recipe: soup,
        },
        {
          id: "x",
          day: 2,
          portions: null,
          oneOffName: "Apple",
          recipe: null,
        },
        {
          id: "y",
          day: 4,
          portions: null,
          oneOffName: " apple ",
          recipe: null,
        },
        {
          id: "z",
          day: 4,
          portions: null,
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
            days: "Mon, Wed",
          },
        ],
        oneOffs: [
          {
            name: "Apple",
            count: 2,
            entryIds: ["x", "y"],
            days: "Tue, Thu",
          },
          {
            name: "Coffee",
            count: 1,
            entryIds: ["z"],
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
    type Row = Record<string, unknown>;
    // What was inserted in one createMany, without the generated id and time.
    const insertedLines = () =>
      (prisma.shoppingLine.createMany.mock.calls[0]![0] as { data: Row[] })
        .data;
    const createdLines = () =>
      insertedLines().map(({ id: _id, createdAt: _at, ...line }) => line);
    const createdSources = () =>
      (
        prisma.shoppingLineSource.createMany.mock.calls[0]![0] as {
          data: Row[];
        }
      ).data;

    it("acceptance: soup planned once, adjusted to 2 portions → 250 g beef (nothing is marked)", async () => {
      entries(E1);
      const r = await service.addFromPlan(OWNER, {
        entryIds: [E1],
        portions: [{ recipeId: SOUP, portions: 2 }],
      });
      const lines = insertedLines();
      expect(lines[0]).toEqual({
        id: expect.any(String),
        listId: LIST,
        ingredientId: BEEF,
        dimensionKey: "MASS",
        quantity: D(250),
        createdAt: expect.any(Date),
      });
      expect(createdSources()[0]).toEqual({
        lineId: lines[0]!.id,
        kind: "PLAN",
        recipeTitle: "Soup",
        portions: 2,
        days: "Mon",
        quantity: D(250),
        unit: "G",
      });
      expect(r).toEqual({ linesAdded: 3, linesMerged: 0 });
      expect(prisma.planEntry.updateMany).not.toHaveBeenCalled();
      expect(prisma.$queryRaw).toHaveBeenCalled(); // list lock
    });

    it("scales by portions / base portions: 1 portion → 125 g, 0.5 onion", async () => {
      entries(E1);
      await service.addFromPlan(OWNER, {
        entryIds: [E1],
        portions: [{ recipeId: SOUP, portions: 1 }],
      });
      expect(createdLines()).toEqual([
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

    it("0 portions adds nothing", async () => {
      entries(E1, E2);
      const r = await service.addFromPlan(OWNER, {
        entryIds: [E1, E2],
        portions: [{ recipeId: SOUP, portions: 0 }],
      });
      expect(r).toEqual({ linesAdded: 0, linesMerged: 0 });
      expect(prisma.shoppingLine.createMany).not.toHaveBeenCalled();
      expect(prisma.shoppingLineSource.createMany).not.toHaveBeenCalled();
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
      expect(createdLines()).toEqual([
        { listId: LIST, text: "Apple (2×)" },
        { listId: LIST, text: "Coffee" },
      ]);
      expect(createdSources()).toEqual([
        {
          lineId: expect.any(String),
          kind: "PLAN",
          recipeTitle: "Apple",
          days: "Mon, Wed",
        },
        {
          lineId: expect.any(String),
          kind: "PLAN",
          recipeTitle: "Coffee",
          days: "Tue",
        },
      ]);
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

    it("writes a full week in a few statements, whatever its size", async () => {
      // 14 recipes of 12 lines each; every recipe also uses the beef, and
      // recipes 0 and 1 both use ing-0-0, which is already on the list.
      const recipes = Array.from({ length: 14 }, (_, r) => ({
        id: `recipe-${r}`,
        title: `Recipe ${r}`,
        basePortions: 1,
        lines: [
          { ingredientId: BEEF, amount: D(100), unit: "G" },
          ...Array.from({ length: 11 }, (_, l) => ({
            ingredientId: r === 1 && l === 10 ? "ing-0-0" : `ing-${r}-${l}`,
            amount: D(1),
            unit: "PIECE",
          })),
        ],
      }));
      prisma.planEntry.findMany.mockResolvedValue(
        recipes.map((recipe, i) => ({
          id: `entry-${i}`,
          day: (i % 7) + 1,
          oneOffName: null,
          recipe,
        })) as never,
      );
      prisma.shoppingLine.findMany.mockResolvedValue([
        {
          id: "old-onion",
          ingredientId: "ing-0-0",
          dimensionKey: "PIECE",
          quantity: D(2),
          ticked: false,
          createdAt: new Date(0),
        },
      ] as never);
      const r = await service.addFromPlan(OWNER, {
        entryIds: recipes.map((_, i) => `entry-${i}`),
        portions: recipes.map((x) => ({ recipeId: x.id, portions: 1 })),
      });

      // Beef merges into the line it created itself; ing-0-0 twice into "old-onion".
      expect(r).toEqual({ linesAdded: 1 + 14 * 11 - 2, linesMerged: 13 + 2 });
      expect(prisma.shoppingLine.createMany).toHaveBeenCalledTimes(1);
      expect(prisma.shoppingLineSource.createMany).toHaveBeenCalledTimes(1);
      expect(prisma.shoppingLine.create).not.toHaveBeenCalled();
      expect(prisma.shoppingLineSource.create).not.toHaveBeenCalled();
      expect(prisma.shoppingLine.update).toHaveBeenCalledTimes(1);
      expect(prisma.shoppingLine.update).toHaveBeenCalledWith({
        where: { id: "old-onion" },
        data: { dimensionKey: "PIECE", quantity: D(4) },
      });

      const lines = insertedLines();
      expect(lines).toHaveLength(153);
      const beef = lines.filter((l) => l.ingredientId === BEEF);
      expect(beef).toHaveLength(1);
      expect(beef[0]!.quantity).toEqual(D(1400));
      // Ascending times keep the order they were added in.
      const times = lines.map((l) => (l.createdAt as Date).getTime());
      expect(times).toEqual([...times].sort((a, b) => a - b));
      expect(new Set(times).size).toBe(times.length);
      // Every recipe line keeps its own source, on the line it landed on.
      const sources = createdSources();
      expect(sources).toHaveLength(14 * 12);
      expect(sources.filter((s) => s.lineId === beef[0]!.id)).toHaveLength(14);
      expect(sources.filter((s) => s.lineId === "old-onion")).toHaveLength(2);
    });

    it("refuses more than 2,000 ingredient lines at once, before any write", async () => {
      const recipes = Array.from({ length: 21 }, (_, r) => ({
        id: `recipe-${r}`,
        title: `Recipe ${r}`,
        basePortions: 1,
        lines: Array.from({ length: 100 }, (_, l) => ({
          ingredientId: `ing-${r}-${l}`,
          amount: D(1),
          unit: "PIECE",
        })),
      }));
      prisma.planEntry.findMany.mockResolvedValue(
        recipes.map((recipe, i) => ({
          id: `entry-${i}`,
          day: (i % 7) + 1,
          oneOffName: null,
          recipe,
        })) as never,
      );
      const err = await service
        .addFromPlan(OWNER, {
          entryIds: recipes.map((_, i) => `entry-${i}`),
          portions: recipes.map((x) => ({ recipeId: x.id, portions: 1 })),
        })
        .catch((e: unknown) => e);
      expect((err as BadRequestException).getResponse()).toMatchObject({
        type: "https://nexusofconstructs.de/problems/shopping-batch-limit",
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it("refuses a batch that would pass 500 lines on the list", async () => {
      entries(E1);
      prisma.shoppingLine.count.mockResolvedValue(498);
      const err = await service
        .addFromPlan(OWNER, {
          entryIds: [E1],
          portions: [{ recipeId: SOUP, portions: 2 }],
        })
        .catch((e: unknown) => e);
      expect((err as BadRequestException).getResponse()).toMatchObject({
        type: "https://nexusofconstructs.de/problems/shopping-line-limit",
      });
      expect(prisma.shoppingLine.createMany).not.toHaveBeenCalled();
    });

    it("runs in a transaction with more room than Prisma's 5 s default", async () => {
      entries(E1);
      await service.addFromPlan(OWNER, {
        entryIds: [E1],
        portions: [{ recipeId: SOUP, portions: 1 }],
      });
      expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
        timeout: 15_000,
      });
    });
  });
});
