import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import type { PrismaService } from "../../src/prisma/prisma.service";
import { AdminIngredientsService } from "../../src/ingredients/admin-ingredients.service";
import {
  IngredientsService,
  matchQuality,
} from "../../src/ingredients/ingredients.service";

const USER = "11111111-1111-1111-1111-111111111111";
const P2002 = new Prisma.PrismaClientKnownRequestError("dup", {
  code: "P2002",
  clientVersion: "test",
});

function global(
  id: string,
  de: string,
  en: string,
  unit: string | null = null,
) {
  return {
    id,
    ownerUserId: null,
    defaultUnit: unit,
    names: [
      { locale: "de", name: de },
      { locale: "en", name: en },
    ],
  };
}
function mine(id: string, name: string) {
  return {
    id,
    ownerUserId: USER,
    defaultUnit: null,
    names: [{ locale: "und", name }],
  };
}

describe("IngredientsService (API)", () => {
  let prisma: DeepMockProxy<PrismaService>;
  let service: IngredientsService;

  beforeEach(() => {
    prisma = mockDeep<PrismaService>();
    prisma.$transaction.mockImplementation(((fn: (tx: unknown) => unknown) =>
      fn(prisma)) as never);
    service = new IngredientsService(prisma as unknown as PrismaService);
  });

  describe("search", () => {
    type Row = { id: string };
    /** The name query finds these rows (first call), nothing after that. */
    function found(rows: Row[], more: Row[] = []) {
      prisma.ingredientName.findMany
        .mockResolvedValueOnce(
          rows.map((r) => ({ ingredientId: r.id })) as never,
        )
        .mockResolvedValueOnce(
          more.map((r) => ({ ingredientId: r.id })) as never,
        )
        .mockResolvedValue([]);
      prisma.ingredient.findMany
        .mockResolvedValueOnce(rows as never)
        .mockResolvedValueOnce(more as never);
    }
    const nameQuery = (call: number) =>
      prisma.ingredientName.findMany.mock.calls[call]![0]!;

    it("ranks global before private, prefix before contains, then A–Z", async () => {
      found(
        [global("g2", "Hackepeter", "Seasoned pork mince")],
        [
          mine("p1", "Hackbällchen-Mix"),
          global("g1", "Rinderhackfleisch", "Ground beef"),
          global("g3", "Schweinehackfleisch", "Ground pork"),
        ],
      );

      const hits = await service.search(USER, { q: "hack" });

      expect(hits.map((h) => h.id)).toEqual(["g2", "g1", "g3", "p1"]);
      expect(hits[1]).toEqual({
        id: "g1",
        name: "Ground beef",
        scope: "GLOBAL",
        defaultUnit: null,
        nameDe: "Rinderhackfleisch",
        nameEn: "Ground beef",
      });
      expect(hits[3]).toEqual({
        id: "p1",
        name: "Hackbällchen-Mix",
        scope: "PRIVATE",
        defaultUnit: null,
      });
    });

    it.each([
      [
        "butter",
        [
          global("g1", "Butterpilz", "Brown-yellow boletus"),
          global("g2", "Butter", "Butter"),
          global("g3", "Buttermilch", "Buttermilk"),
        ],
        ["g2", "g1", "g3"],
      ],
      [
        "salz",
        [
          global("g1", "Salzlakenkäse", "Brine cheese"),
          global("g2", "Salz", "Salt"),
        ],
        ["g2", "g1"],
      ],
      [
        "rot",
        [
          global("g1", "Paprika rot", "Red bell pepper"),
          global("g2", "Rote Rübe", "Beetroot"),
          global("g3", "Karotte", "Carrot"),
        ],
        ["g2", "g1", "g3"],
      ],
    ])(
      "ranks exact, then prefix, then word start, then contains (%s)",
      async (q, rows, expected) => {
        found(rows);
        expect((await service.search(USER, { q })).map((h) => h.id)).toEqual(
          expected,
        );
      },
    );

    it("treats accents and case like the database does when ranking", async () => {
      found([global("g1", "Zwiebel", "Onion"), global("g2", "Öl", "Oil")]);
      const hits = await service.search(USER, { q: "ol" });
      // "Öl" starts with "ol" once folded; "Onion" doesn't (it only matched via the DB).
      expect(hits.map((h) => h.id)).toEqual(["g2", "g1"]);
    });

    it("orders equal names by id", async () => {
      found([mine("p2", "Tofu"), mine("p1", "Tofu")]);
      const hits = await service.search(USER, { q: "tofu", scope: "private" });
      expect(hits.map((h) => h.id)).toEqual(["p1", "p2"]);
    });

    it("matches name prefixes in the scope first, then contains for the rest, wildcards escaped", async () => {
      found([mine("p1", "50% Sahne")], [mine("p2", "Rahm 50%")]);

      const hits = await service.search(USER, {
        q: "50%",
        scope: "private",
        limit: 5,
      });

      expect(hits.map((h) => h.id)).toEqual(["p1", "p2"]);
      expect(nameQuery(0)).toEqual({
        where: { scopeKey: { in: [USER] }, name: { startsWith: "50\\%" } },
        select: { ingredientId: true },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        take: 500,
      });
      expect(nameQuery(1).where).toEqual({
        scopeKey: { in: [USER] },
        name: { contains: "50\\%" },
        ingredientId: { notIn: ["p1"] },
      });
    });

    it("skips the contains match when prefix hits fill the global group", async () => {
      found(
        Array.from({ length: 3 }, (_, i) =>
          global(`g${i}`, `Salz ${i}`, `Salt ${i}`),
        ),
      );
      await service.search(USER, { q: "salz", limit: 3 });
      expect(prisma.ingredientName.findMany).toHaveBeenCalledTimes(1);
    });

    it("still looks for contains hits when the prefix hits are only private", async () => {
      found(Array.from({ length: 3 }, (_, i) => mine(`p${i}`, `Salz ${i}`)));
      await service.search(USER, { q: "salz", limit: 3 });
      expect(prisma.ingredientName.findMany).toHaveBeenCalledTimes(2);
    });

    it("lists everything in scope without a query, up to the limit", async () => {
      found(
        Array.from({ length: 30 }, (_, i) =>
          mine(`p${i}`, `Item ${String(i).padStart(2, "0")}`),
        ),
      );
      const hits = await service.search(USER, { scope: "private" });
      expect(hits).toHaveLength(20);
      expect(hits[0]!.name).toBe("Item 00");
      expect(nameQuery(0).where).toEqual({ scopeKey: { in: [USER] } });
      expect(prisma.ingredientName.findMany).toHaveBeenCalledTimes(1);
    });

    it("searches global and own private by default, and global alone on request", async () => {
      found([]);
      await service.search(USER, { q: "x" });
      expect(nameQuery(0).where).toMatchObject({
        scopeKey: { in: ["GLOBAL", USER] },
      });
      found([]);
      await service.search(USER, { q: "x", scope: "global" });
      expect(nameQuery(2).where).toMatchObject({
        scopeKey: { in: ["GLOBAL"] },
      });
      expect(prisma.ingredient.findMany).not.toHaveBeenCalled();
    });
  });

  describe("private ingredients", () => {
    it("creates with the user's scope key and the und locale", async () => {
      prisma.ingredient.create.mockResolvedValue(mine("p1", "Tofu") as never);
      await service.createPrivate(USER, { name: "Tofu", defaultUnit: "G" });
      expect(prisma.ingredient.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            ownerUserId: USER,
            defaultUnit: "G",
            names: {
              create: {
                scopeKey: USER,
                locale: "und",
                name: "Tofu",
                nameNormalized: "tofu",
              },
            },
          },
        }),
      );
    });

    it("refuses a 501st own ingredient", async () => {
      prisma.ingredient.count.mockResolvedValue(500);
      const err = await service
        .createPrivate(USER, { name: "Tofu" })
        .catch((e: unknown) => e);
      expect((err as BadRequestException).getResponse()).toMatchObject({
        status: 400,
        type: "https://nexusofconstructs.de/problems/ingredient-limit",
      });
      expect(prisma.ingredient.count).toHaveBeenCalledWith({
        where: { ownerUserId: USER },
      });
      expect(prisma.ingredient.create).not.toHaveBeenCalled();
    });

    it("turns a duplicate name into 409", async () => {
      prisma.ingredient.create.mockRejectedValue(P2002);
      await expect(
        service.createPrivate(USER, { name: "Tofu" }),
      ).rejects.toThrow(ConflictException);
    });

    it("renames and clears the unit; 409 on a duplicate", async () => {
      prisma.ingredient.findFirst.mockResolvedValue(
        mine("p1", "Tofu") as never,
      );
      prisma.recipeIngredient.findMany.mockResolvedValue([]);
      await service.updatePrivate(USER, "p1", {
        name: "Räuchertofu",
        defaultUnit: null,
      });
      expect(prisma.ingredientName.update).toHaveBeenCalledWith({
        where: { ingredientId_locale: { ingredientId: "p1", locale: "und" } },
        data: {
          scopeKey: USER,
          locale: "und",
          name: "Räuchertofu",
          nameNormalized: "räuchertofu",
        },
      });
      expect(prisma.ingredient.update).toHaveBeenCalledWith({
        where: { id: "p1" },
        data: { defaultUnit: null },
      });

      prisma.ingredientName.update.mockRejectedValue(P2002);
      await expect(
        service.updatePrivate(USER, "p1", { name: "Tofu 2" }),
      ).rejects.toThrow(ConflictException);
    });

    it.each(["update", "usage", "delete", "replace"])(
      "%s is a 404 for a global or another user's ingredient",
      async (action) => {
        prisma.ingredient.findFirst.mockResolvedValue(null);
        const call = {
          update: () => service.updatePrivate(USER, "x", { name: "n" }),
          usage: () => service.usage(USER, "x"),
          delete: () => service.deletePrivate(USER, "x"),
          replace: () => service.replaceWithGlobal(USER, "x", "g1"),
        }[action]!;
        await expect(call()).rejects.toThrow(NotFoundException);
        expect(prisma.ingredient.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({ where: { id: "x", ownerUserId: USER } }),
        );
        expect(prisma.ingredient.delete).not.toHaveBeenCalled();
        expect(prisma.recipeIngredient.updateMany).not.toHaveBeenCalled();
      },
    );

    it("lists own private ingredients with recipe counts, A–Z", async () => {
      prisma.ingredient.findMany.mockResolvedValue([
        mine("p2", "Tofu"),
        mine("p1", "Brühe"),
      ] as never);
      prisma.recipeIngredient.findMany.mockResolvedValue([
        { ingredientId: "p1" },
        { ingredientId: "p1" },
      ] as never);
      expect(await service.listMine(USER)).toEqual([
        { id: "p1", name: "Brühe", defaultUnit: null, usageCount: 2 },
        { id: "p2", name: "Tofu", defaultUnit: null, usageCount: 0 },
      ]);
      expect(prisma.recipeIngredient.findMany).toHaveBeenCalledWith({
        where: { ingredientId: { in: ["p2", "p1"] } },
        distinct: ["ingredientId", "recipeId"],
        select: { ingredientId: true },
      });
    });

    it("deletes and reports how many recipes lost a line", async () => {
      prisma.ingredient.findFirst.mockResolvedValue(
        mine("p1", "Tofu") as never,
      );
      prisma.recipeIngredient.findMany.mockResolvedValue([
        { recipeId: "r1" },
        { recipeId: "r2" },
      ] as never);
      expect(await service.deletePrivate(USER, "p1")).toEqual({
        removedFromRecipes: 2,
      });
      expect(prisma.ingredient.delete).toHaveBeenCalledWith({
        where: { id: "p1" },
      });
    });
  });

  describe("replaceWithGlobal", () => {
    beforeEach(() => {
      prisma.ingredient.findFirst.mockImplementation(((args: {
        where: { id: string };
      }) =>
        Promise.resolve(
          args.where.id === "p1"
            ? mine("p1", "Hack")
            : args.where.id === "g1"
              ? { id: "g1" }
              : null,
        )) as never);
    });

    it("re-points the lines and deletes the private ingredient", async () => {
      prisma.recipeIngredient.findMany.mockResolvedValue([
        { recipeId: "r1" },
      ] as never);
      expect(await service.replaceWithGlobal(USER, "p1", "g1")).toEqual({
        updatedRecipes: 1,
      });
      expect(prisma.ingredient.findFirst).toHaveBeenCalledWith({
        where: { id: "g1", ownerUserId: null },
        select: { id: true },
      });
      expect(prisma.recipeIngredient.updateMany).toHaveBeenCalledWith({
        where: { ingredientId: "p1" },
        data: { ingredientId: "g1" },
      });
      expect(prisma.ingredient.delete).toHaveBeenCalledWith({
        where: { id: "p1" },
      });
    });

    it("rejects a target that isn't global", async () => {
      await expect(
        service.replaceWithGlobal(USER, "p1", "p-other"),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.recipeIngredient.updateMany).not.toHaveBeenCalled();
      expect(prisma.ingredient.delete).not.toHaveBeenCalled();
    });
  });
});

describe("matchQuality", () => {
  it.each([
    ["Butter", "butter", 0],
    ["Müsli", "musli", 0],
    ["Buttermilch", "butter", 1],
    ["Paprika rot", "rot", 2],
    ["Karotte/Möhre", "mohre", 2],
    ["Rinderhackfleisch", "hack", 3],
  ])("%s for %s → %i", (name, q, quality) => {
    expect(matchQuality(name, q)).toBe(quality);
  });
});

describe("AdminIngredientsService", () => {
  let prisma: DeepMockProxy<PrismaService>;
  let admin: AdminIngredientsService;

  beforeEach(() => {
    prisma = mockDeep<PrismaService>();
    prisma.$transaction.mockImplementation(((fn: (tx: unknown) => unknown) =>
      fn(prisma)) as never);
    admin = new AdminIngredientsService(
      prisma as unknown as PrismaService,
      new IngredientsService(prisma as unknown as PrismaService),
    );
  });

  it("lists only global ingredients, A–Z by English name, paged", async () => {
    prisma.ingredient.findMany.mockResolvedValue([
      {
        ...global("g1", "Zwiebel", "Onion", "PIECE"),
        source: "BLS",
        sourceCode: "G480100",
        sourceVersion: "4.0",
      },
      {
        ...global("g2", "Butter", "Butter"),
        source: null,
        sourceCode: null,
        sourceVersion: null,
      },
    ] as never);
    prisma.recipeIngredient.findMany.mockResolvedValue([
      { ingredientId: "g2" },
    ] as never);

    const page = await admin.list({ q: "r", pageSize: 1 });

    expect(prisma.ingredient.findMany).toHaveBeenCalledWith({
      where: {
        ownerUserId: null,
        names: { some: { name: { contains: "r" } } },
      },
      include: { names: true },
    });
    expect(page).toEqual({
      items: [
        {
          id: "g2",
          nameDe: "Butter",
          nameEn: "Butter",
          defaultUnit: null,
          source: null,
          sourceCode: null,
          sourceVersion: null,
          usageCount: 1,
        },
      ],
      total: 2,
      page: 1,
      pageSize: 1,
    });
  });

  it("creates a global ingredient with both names", async () => {
    prisma.ingredient.create.mockResolvedValue({
      ...global("g9", "Lauch", "Leek"),
      source: null,
      sourceCode: null,
      sourceVersion: null,
    } as never);
    await admin.create({
      nameDe: "Lauch",
      nameEn: "Leek",
      defaultUnit: "PIECE",
    });
    expect(prisma.ingredient.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          ownerUserId: null,
          defaultUnit: "PIECE",
          names: {
            create: [
              {
                scopeKey: "GLOBAL",
                locale: "de",
                name: "Lauch",
                nameNormalized: "lauch",
              },
              {
                scopeKey: "GLOBAL",
                locale: "en",
                name: "Leek",
                nameNormalized: "leek",
              },
            ],
          },
        },
      }),
    );
  });

  it("turns a duplicate global name into 409", async () => {
    prisma.ingredient.create.mockRejectedValue(P2002);
    await expect(
      admin.create({ nameDe: "Lauch", nameEn: "Leek" }),
    ).rejects.toThrow(ConflictException);
  });

  it("is a 404 when editing a private ingredient's id", async () => {
    prisma.ingredient.findFirst.mockResolvedValue(null);
    await expect(admin.update("p1", { nameEn: "x" })).rejects.toThrow(
      NotFoundException,
    );
    expect(prisma.ingredient.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "p1", ownerUserId: null } }),
    );
    expect(prisma.ingredientName.upsert).not.toHaveBeenCalled();
  });

  it("edits only the names that were sent", async () => {
    prisma.ingredient.findFirst.mockResolvedValue({
      ...global("g1", "Zwiebel", "Onion"),
      source: "BLS",
      sourceCode: "G480100",
      sourceVersion: "4.0",
    } as never);
    prisma.recipeIngredient.findMany.mockResolvedValue([]);
    await admin.update("g1", { nameEn: "Yellow onion" });
    expect(prisma.ingredientName.upsert).toHaveBeenCalledTimes(1);
    expect(prisma.ingredientName.upsert).toHaveBeenCalledWith({
      where: { ingredientId_locale: { ingredientId: "g1", locale: "en" } },
      create: {
        ingredientId: "g1",
        scopeKey: "GLOBAL",
        locale: "en",
        name: "Yellow onion",
        nameNormalized: "yellow onion",
      },
      update: {
        scopeKey: "GLOBAL",
        locale: "en",
        name: "Yellow onion",
        nameNormalized: "yellow onion",
      },
    });
    expect(prisma.ingredient.update).not.toHaveBeenCalled();
  });
});
