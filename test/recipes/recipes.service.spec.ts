import { NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import type { IngredientsService } from "../../src/ingredients/ingredients.service";
import type { PrismaService } from "../../src/prisma/prisma.service";
import type { SaveRecipeDto } from "../../src/recipes/dto/save-recipe.dto";
import { RecipesService, copyTitle } from "../../src/recipes/recipes.service";
import {
  MY_STOCK,
  ONION,
  OTHER,
  OWNER,
  RECIPE_ID,
  recipeRow,
} from "./fixtures";

describe("RecipesService", () => {
  let prisma: DeepMockProxy<PrismaService>;
  let ingredients: DeepMockProxy<IngredientsService>;
  let service: RecipesService;

  beforeEach(() => {
    prisma = mockDeep<PrismaService>();
    ingredients = mockDeep<IngredientsService>();
    prisma.$transaction.mockImplementation(((arg: unknown) =>
      typeof arg === "function"
        ? (arg as (tx: unknown) => unknown)(prisma)
        : Promise.all(arg as Promise<unknown>[])) as never);
    service = new RecipesService(
      prisma as unknown as PrismaService,
      ingredients as unknown as IngredientsService,
    );
  });

  const dto: SaveRecipeDto = {
    title: "Onion soup",
    basePortions: 4,
    kcalPerPortion: 320,
    ingredients: [
      { ingredientId: ONION, amount: "0.5", unit: "KG", note: "sliced" },
      { ingredientId: MY_STOCK, unit: "PINCH" },
    ],
    steps: ["Slice the onions.", "Simmer."],
  };

  describe("create", () => {
    it("checks the ingredients, then stores lines and steps in array order", async () => {
      prisma.recipe.create.mockResolvedValue(recipeRow() as never);

      await service.create(OWNER, dto);

      expect(ingredients.assertUsableBy).toHaveBeenCalledWith(OWNER, [
        ONION,
        MY_STOCK,
      ]);
      const data = prisma.recipe.create.mock.calls[0]![0].data;
      expect(data).toMatchObject({
        ownerUserId: OWNER,
        title: "Onion soup",
        descriptionMd: null,
        timeMinutes: null,
        steps: {
          create: [
            { position: 0, text: "Slice the onions." },
            { position: 1, text: "Simmer." },
          ],
        },
      });
      const lines = (data.lines as { create: Record<string, unknown>[] })
        .create;
      expect(lines[0]).toMatchObject({
        position: 0,
        ingredientId: ONION,
        unit: "KG",
        note: "sliced",
      });
      expect(String(lines[0]!["amount"])).toBe("0.5");
      expect(lines[1]).toMatchObject({
        position: 1,
        amount: null,
        unit: "PINCH",
        note: null,
      });
    });

    it("does not write when an ingredient is not usable", async () => {
      ingredients.assertUsableBy.mockRejectedValue(new Error("400"));
      await expect(service.create(OWNER, dto)).rejects.toThrow("400");
      expect(prisma.recipe.create).not.toHaveBeenCalled();
    });
  });

  describe("get", () => {
    it("maps lines with display names, scope and amount strings", async () => {
      prisma.recipe.findFirst.mockResolvedValue(recipeRow() as never);

      const view = await service.get(OWNER, RECIPE_ID);

      expect(prisma.recipe.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: RECIPE_ID, ownerUserId: OWNER },
        }),
      );
      expect(view.ingredients).toEqual([
        {
          ingredientId: ONION,
          name: "Onion",
          scope: "GLOBAL",
          amount: "0.5",
          unit: "KG",
          note: "sliced",
        },
        {
          ingredientId: MY_STOCK,
          name: "Omas Brühe",
          scope: "PRIVATE",
          amount: null,
          unit: null,
          note: null,
        },
      ]);
      expect(view.steps).toEqual(["Slice the onions.", "Simmer."]);
    });

    it("formats whole amounts without decimals", async () => {
      const row = recipeRow();
      row.lines[0]!.amount = new Prisma.Decimal("250.000");
      prisma.recipe.findFirst.mockResolvedValue(row as never);
      expect((await service.get(OWNER, RECIPE_ID)).ingredients[0]!.amount).toBe(
        "250",
      );
    });

    it("is a 404 for another user's recipe", async () => {
      prisma.recipe.findFirst.mockResolvedValue(null);
      await expect(service.get(OTHER, RECIPE_ID)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe("list", () => {
    beforeEach(() => {
      prisma.recipe.count.mockResolvedValue(30 as never);
      prisma.recipe.findMany.mockResolvedValue([] as never);
    });

    it("defaults to 24 per page, most recently updated first", async () => {
      const page = await service.list(OWNER, {});
      expect(prisma.recipe.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { ownerUserId: OWNER },
          orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
          skip: 0,
          take: 24,
        }),
      );
      expect(page).toEqual({ items: [], total: 30, page: 1, pageSize: 24 });
    });

    it("sorts A–Z and pages", async () => {
      await service.list(OWNER, { sort: "title", page: 3, pageSize: 10 });
      expect(prisma.recipe.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ title: "asc" }, { id: "asc" }],
          skip: 20,
          take: 10,
        }),
      );
    });

    it("searches the title and every ingredient name, with wildcards escaped", async () => {
      await service.list(OWNER, { q: "50%_a\\b" });
      const contains = "50\\%\\_a\\\\b";
      const where = {
        ownerUserId: OWNER,
        OR: [
          { title: { contains } },
          {
            lines: {
              some: { ingredient: { names: { some: { name: { contains } } } } },
            },
          },
        ],
      };
      expect(prisma.recipe.count).toHaveBeenCalledWith({ where });
      expect(prisma.recipe.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where }),
      );
    });
  });

  describe("replace", () => {
    it("checks ownership and ingredients, then replaces lines and steps", async () => {
      prisma.recipe.findFirst.mockResolvedValue(recipeRow() as never);
      prisma.recipe.update.mockResolvedValue(recipeRow() as never);

      await service.replace(OWNER, RECIPE_ID, { ...dto, steps: ["Only step"] });

      expect(ingredients.assertUsableBy).toHaveBeenCalledWith(OWNER, [
        ONION,
        MY_STOCK,
      ]);
      expect(prisma.recipeIngredient.deleteMany).toHaveBeenCalledWith({
        where: { recipeId: RECIPE_ID },
      });
      expect(prisma.recipeStep.deleteMany).toHaveBeenCalledWith({
        where: { recipeId: RECIPE_ID },
      });
      const data = prisma.recipe.update.mock.calls[0]![0].data;
      expect(data.steps).toEqual({
        create: [{ position: 0, text: "Only step" }],
      });
      expect(data).toMatchObject({ descriptionMd: null, timeMinutes: null });
    });

    it("is a 404 for another user's recipe, before touching anything", async () => {
      prisma.recipe.findFirst.mockResolvedValue(null);
      await expect(service.replace(OTHER, RECIPE_ID, dto)).rejects.toThrow(
        NotFoundException,
      );
      expect(ingredients.assertUsableBy).not.toHaveBeenCalled();
      expect(prisma.recipe.update).not.toHaveBeenCalled();
    });
  });

  describe("delete", () => {
    it("deletes an owned recipe", async () => {
      prisma.recipe.findFirst.mockResolvedValue(recipeRow() as never);
      await service.delete(OWNER, RECIPE_ID);
      expect(prisma.recipe.delete).toHaveBeenCalledWith({
        where: { id: RECIPE_ID },
      });
    });

    it("is a 404 for another user's recipe", async () => {
      prisma.recipe.findFirst.mockResolvedValue(null);
      await expect(service.delete(OTHER, RECIPE_ID)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.recipe.delete).not.toHaveBeenCalled();
    });
  });

  describe("duplicate", () => {
    it("copies fields, lines and steps under a (copy) title", async () => {
      prisma.recipe.findFirst.mockResolvedValue(recipeRow() as never);
      prisma.recipe.create.mockResolvedValue(recipeRow() as never);

      await service.duplicate(OWNER, RECIPE_ID);

      const data = prisma.recipe.create.mock.calls[0]![0].data;
      expect(data).toMatchObject({
        ownerUserId: OWNER,
        title: "Onion soup (copy)",
        descriptionMd: "**Hot**",
        basePortions: 4,
        kcalPerPortion: 320,
        timeMinutes: 45,
        steps: {
          create: [
            { position: 0, text: "Slice the onions." },
            { position: 1, text: "Simmer." },
          ],
        },
      });
      const lines = (data.lines as { create: Record<string, unknown>[] })
        .create;
      expect(
        lines.map((l) => [
          l["position"],
          l["ingredientId"],
          String(l["amount"]),
          l["unit"],
        ]),
      ).toEqual([
        [0, ONION, "0.5", "KG"],
        [1, MY_STOCK, "null", null],
      ]);
    });

    it("is a 404 for another user's recipe", async () => {
      prisma.recipe.findFirst.mockResolvedValue(null);
      await expect(service.duplicate(OTHER, RECIPE_ID)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.recipe.create).not.toHaveBeenCalled();
    });
  });

  it("keeps copied titles within 200 characters", () => {
    expect(copyTitle("Soup")).toBe("Soup (copy)");
    const long = copyTitle("x".repeat(200));
    expect(long).toHaveLength(200);
    expect(long.endsWith("x (copy)")).toBe(true);
  });
});
