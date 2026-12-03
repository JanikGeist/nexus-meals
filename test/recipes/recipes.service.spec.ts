import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import {
  FilesUnavailableError,
  type FilesClient,
} from "../../src/files/files.client";
import type { IngredientsService } from "../../src/ingredients/ingredients.service";
import type { PrismaService } from "../../src/prisma/prisma.service";
import type { SaveRecipeDto } from "../../src/recipes/dto/save-recipe.dto";
import {
  RecipesService,
  copyTitle,
  storedExcerpt,
} from "../../src/recipes/recipes.service";
import {
  MY_STOCK,
  ONION,
  OTHER,
  OWNER,
  RECIPE_ID,
  recipeRow,
} from "./fixtures";

const summaryRow = () => ({
  id: RECIPE_ID,
  title: "Onion soup",
  kcalPerPortion: 320,
  basePortions: 4,
  timeMinutes: null,
  imageFileId: null,
  excerpt: null,
  updatedAt: new Date(),
});

describe("RecipesService", () => {
  let prisma: DeepMockProxy<PrismaService>;
  let ingredients: DeepMockProxy<IngredientsService>;
  let files: DeepMockProxy<FilesClient>;
  let service: RecipesService;

  beforeEach(() => {
    prisma = mockDeep<PrismaService>();
    ingredients = mockDeep<IngredientsService>();
    files = mockDeep<FilesClient>();
    prisma.$transaction.mockImplementation(((arg: unknown) =>
      typeof arg === "function"
        ? (arg as (tx: unknown) => unknown)(prisma)
        : Promise.all(arg as Promise<unknown>[])) as never);
    service = new RecipesService(
      prisma as unknown as PrismaService,
      ingredients as unknown as IngredientsService,
      files as unknown as FilesClient,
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
          createMany: {
            data: [
              { position: 0, text: "Slice the onions." },
              { position: 1, text: "Simmer." },
            ],
          },
        },
      });
      const lines = (
        data.lines as { createMany: { data: Record<string, unknown>[] } }
      ).createMany.data;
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
          orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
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
      expect(prisma.recipe.findMany).toHaveBeenCalledWith({
        where,
        select: { id: true, title: true, updatedAt: true },
      });
    });

    it("ranks title matches first, pages the ranked list and keeps that order", async () => {
      const at = (d: number) => new Date(Date.UTC(2026, 9, d));
      const hits = [
        { id: "i", title: "Caprese salad", updatedAt: at(9) }, // ingredient only
        { id: "w", title: "Fresh tomato soup", updatedAt: at(8) }, // word start
        { id: "s", title: "Tomaten Suppe", updatedAt: at(1) }, // starts with
        { id: "c", title: "Pomodoro pasta", updatedAt: at(7) }, // ingredient only
      ];
      prisma.recipe.findMany
        .mockResolvedValueOnce(hits as never)
        .mockImplementationOnce(((args: { where: { id: { in: string[] } } }) =>
          Promise.resolve(
            // The database returns the page in its own order.
            [...args.where.id.in].reverse().map((id) => ({
              ...summaryRow(),
              id,
              title: hits.find((h) => h.id === id)!.title,
            })),
          )) as never);
      const page = await service.list(OWNER, {
        q: "tomat",
        page: 1,
        pageSize: 3,
      });
      expect(page.total).toBe(4);
      expect(page.items.map((r) => r.id)).toEqual(["s", "w", "i"]);
      expect(prisma.recipe.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { id: { in: ["s", "w", "i"] }, ownerUserId: OWNER },
        }),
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
        createMany: { data: [{ position: 0, text: "Only step" }] },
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

  describe("update", () => {
    it("changes only the fields sent and leaves lines, steps and the cover alone", async () => {
      prisma.recipe.findFirst.mockResolvedValue(recipeRow() as never);
      prisma.recipe.update.mockResolvedValue(recipeRow() as never);

      await service.update(OWNER, RECIPE_ID, {
        basePortions: 6,
        timeMinutes: null,
      });

      expect(ingredients.assertUsableBy).not.toHaveBeenCalled();
      expect(prisma.recipeIngredient.deleteMany).not.toHaveBeenCalled();
      expect(prisma.recipeStep.deleteMany).not.toHaveBeenCalled();
      expect(prisma.recipe.update.mock.calls[0]![0].data).toEqual({
        basePortions: 6,
        timeMinutes: null,
      });
    });

    it("replaces the lines when sent, after checking the ingredients", async () => {
      prisma.recipe.findFirst.mockResolvedValue(recipeRow() as never);
      prisma.recipe.update.mockResolvedValue(recipeRow() as never);

      await service.update(OWNER, RECIPE_ID, {
        ingredients: [{ ingredientId: ONION, amount: 2, unit: "PIECE" }],
      });

      expect(ingredients.assertUsableBy).toHaveBeenCalledWith(OWNER, [ONION]);
      expect(prisma.recipeIngredient.deleteMany).toHaveBeenCalledWith({
        where: { recipeId: RECIPE_ID },
      });
      expect(prisma.recipeStep.deleteMany).not.toHaveBeenCalled();
      const data = prisma.recipe.update.mock.calls[0]![0].data;
      expect(data).not.toHaveProperty("imageFileId");
      expect(data).not.toHaveProperty("steps");
      expect(data.lines).toMatchObject({
        createMany: {
          data: [{ position: 0, ingredientId: ONION, unit: "PIECE" }],
        },
      });
    });

    it.each([
      "title",
      "basePortions",
      "kcalPerPortion",
      "ingredients",
      "steps",
    ])("refuses to clear %s", async (key) => {
      prisma.recipe.findFirst.mockResolvedValue(recipeRow() as never);
      await expect(
        service.update(OWNER, RECIPE_ID, { [key]: null } as never),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.recipe.update).not.toHaveBeenCalled();
    });

    it("is a 404 for another user's recipe, before touching anything", async () => {
      prisma.recipe.findFirst.mockResolvedValue(null);
      await expect(
        service.update(OTHER, RECIPE_ID, { title: "Mine now" }),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.recipe.update).not.toHaveBeenCalled();
    });
  });

  describe("delete", () => {
    it("deletes an owned recipe", async () => {
      prisma.recipe.findFirst.mockResolvedValue(recipeRow() as never);
      prisma.planEntry.findMany.mockResolvedValue([] as never);
      await service.delete(OWNER, RECIPE_ID);
      expect(prisma.planEntry.updateMany).not.toHaveBeenCalled();
      expect(prisma.recipe.delete).toHaveBeenCalledWith({
        where: { id: RECIPE_ID },
      });
    });

    it("first turns planned entries into one-offs with the planned kcal", async () => {
      const order: string[] = [];
      prisma.recipe.findFirst.mockResolvedValue(
        recipeRow({ title: "Onion soup", kcalPerPortion: 320 }) as never,
      );
      prisma.planEntry.findMany.mockResolvedValue([
        { portions: 1 },
        { portions: 3 },
      ] as never);
      prisma.planEntry.updateMany.mockImplementation((() => {
        order.push("convert");
        return Promise.resolve({ count: 1 });
      }) as never);
      prisma.recipe.delete.mockImplementation((() => {
        order.push("delete");
        return Promise.resolve({});
      }) as never);
      await service.delete(OWNER, RECIPE_ID);
      expect(prisma.planEntry.updateMany.mock.calls).toEqual([
        [
          {
            where: { recipeId: RECIPE_ID, portions: 1 },
            data: {
              recipeId: null,
              portions: null,
              oneOffName: "Onion soup",
              oneOffKcal: 320,
            },
          },
        ],
        [
          {
            where: { recipeId: RECIPE_ID, portions: 3 },
            data: {
              recipeId: null,
              portions: null,
              oneOffName: "Onion soup",
              oneOffKcal: 960,
            },
          },
        ],
      ]);
      expect(order).toEqual(["convert", "convert", "delete"]);
    });

    it("cuts a long title to the one-off name length", async () => {
      prisma.recipe.findFirst.mockResolvedValue(
        recipeRow({ title: "x".repeat(200) }) as never,
      );
      prisma.planEntry.findMany.mockResolvedValue([{ portions: 2 }] as never);
      await service.delete(OWNER, RECIPE_ID);
      expect(
        prisma.planEntry.updateMany.mock.calls[0]![0].data.oneOffName,
      ).toHaveLength(120);
    });

    it("counts the plan entries a delete would convert", async () => {
      prisma.recipe.findFirst.mockResolvedValue(recipeRow() as never);
      prisma.planEntry.count.mockResolvedValue(4);
      await expect(service.planUsage(OWNER, RECIPE_ID)).resolves.toEqual({
        entries: 4,
      });
      expect(prisma.planEntry.count).toHaveBeenCalledWith({
        where: { recipeId: RECIPE_ID },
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

  describe("stored excerpt", () => {
    it("is written with the description on create", async () => {
      prisma.recipe.create.mockResolvedValue(recipeRow() as never);
      await service.create(OWNER, {
        ...dto,
        descriptionMd: "# T\n**Hot** soup",
      });
      expect(prisma.recipe.create.mock.calls[0]![0].data).toMatchObject({
        descriptionMd: "# T\n**Hot** soup",
        excerpt: "Hot soup",
      });
    });

    it("follows a changed description on update, and only then", async () => {
      prisma.recipe.findFirst.mockResolvedValue(recipeRow() as never);
      prisma.recipe.update.mockResolvedValue(recipeRow() as never);
      await service.update(OWNER, RECIPE_ID, { descriptionMd: "New *text*" });
      await service.update(OWNER, RECIPE_ID, { descriptionMd: null });
      await service.update(OWNER, RECIPE_ID, { title: "x" });
      const calls = prisma.recipe.update.mock.calls.map((c) => c[0].data);
      expect(calls[0]).toMatchObject({ excerpt: "New text" });
      expect(calls[1]).toMatchObject({ descriptionMd: null, excerpt: null });
      expect(calls[2]).not.toHaveProperty("excerpt");
    });

    it("is copied by duplicate", async () => {
      prisma.recipe.findFirst.mockResolvedValue(
        recipeRow({ excerpt: "Hot" }) as never,
      );
      prisma.recipe.create.mockResolvedValue(recipeRow() as never);
      await service.duplicate(OWNER, RECIPE_ID);
      expect(prisma.recipe.create.mock.calls[0]![0].data).toMatchObject({
        excerpt: "Hot",
      });
    });

    it("tells no description, nothing to preview and text apart", () => {
      expect(storedExcerpt(null)).toBeNull();
      expect(storedExcerpt("")).toBeNull();
      expect(storedExcerpt("![only](x.png)")).toBe("");
      expect(storedExcerpt("Some *soup*")).toBe("Some soup");
    });

    it("lists an empty stored excerpt as null", async () => {
      prisma.recipe.count.mockResolvedValue(1 as never);
      prisma.recipe.findMany.mockResolvedValue([
        { ...recipeRow(), excerpt: "" },
      ] as never);
      const page = await service.list(OWNER, {});
      expect(page.items[0]!.excerpt).toBeNull();
    });
  });

  describe("nested lines and steps", () => {
    it("writes nothing nested for a recipe without lines or steps", async () => {
      prisma.recipe.create.mockResolvedValue(recipeRow() as never);
      await service.create(OWNER, { ...dto, ingredients: [], steps: [] });
      const data = prisma.recipe.create.mock.calls[0]![0].data;
      expect(data.lines).toEqual({});
      expect(data.steps).toEqual({});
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
          createMany: {
            data: [
              { position: 0, text: "Slice the onions." },
              { position: 1, text: "Simmer." },
            ],
          },
        },
      });
      const lines = (
        data.lines as { createMany: { data: Record<string, unknown>[] } }
      ).createMany.data;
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

  describe("cover image", () => {
    const IMAGE = "f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1";
    const withImage: SaveRecipeDto = { ...dto, imageFileId: IMAGE };

    it("accepts an image from the caller's own Files and returns its URLs", async () => {
      files.describe.mockResolvedValue({
        ownerUserId: OWNER,
        contentType: "image/jpeg",
      });
      prisma.recipe.create.mockResolvedValue(
        recipeRow({ imageFileId: IMAGE }) as never,
      );

      const view = await service.create(OWNER, withImage);

      expect(files.describe).toHaveBeenCalledWith(IMAGE);
      expect(prisma.recipe.create.mock.calls[0]![0].data).toMatchObject({
        imageFileId: IMAGE,
      });
      expect(view.imageFileId).toBe(IMAGE);
      expect(view.imageUrl).toBe(
        `/api/meals/recipes/${RECIPE_ID}/image?v=f1f1f1f1`,
      );
      expect(view.thumbnailUrl).toBe(
        `/api/meals/recipes/${RECIPE_ID}/image?size=thumb&v=f1f1f1f1`,
      );
    });

    it.each([
      ["missing", null],
      ["someone else's", { ownerUserId: OTHER, contentType: "image/png" }],
      ["not an image", { ownerUserId: OWNER, contentType: "application/pdf" }],
      [
        "an unsupported image type",
        { ownerUserId: OWNER, contentType: "image/heic" },
      ],
    ])(
      "rejects a %s file with 400 and writes nothing",
      async (_case, description) => {
        files.describe.mockResolvedValue(description as never);
        await expect(service.create(OWNER, withImage)).rejects.toThrow(
          BadRequestException,
        );
        expect(prisma.recipe.create).not.toHaveBeenCalled();
      },
    );

    it("answers 503 when nexus-files is unreachable", async () => {
      files.describe.mockRejectedValue(new FilesUnavailableError("down"));
      await expect(service.create(OWNER, withImage)).rejects.toThrow(
        ServiceUnavailableException,
      );
    });

    it("re-checks only a changed image on replace, and clears it when omitted", async () => {
      prisma.recipe.findFirst.mockResolvedValue(
        recipeRow({ imageFileId: IMAGE }) as never,
      );
      prisma.recipe.update.mockResolvedValue(recipeRow() as never);

      await service.replace(OWNER, RECIPE_ID, withImage);
      expect(files.describe).not.toHaveBeenCalled();

      await service.replace(OWNER, RECIPE_ID, dto);
      expect(prisma.recipe.update.mock.calls[1]![0].data).toMatchObject({
        imageFileId: null,
      });

      files.describe.mockResolvedValue({
        ownerUserId: OWNER,
        contentType: "image/webp",
      });
      await service.replace(OWNER, RECIPE_ID, {
        ...dto,
        imageFileId: "a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2",
      });
      expect(files.describe).toHaveBeenCalledTimes(1);
    });

    it("lists thumbnails without exposing the file id", async () => {
      prisma.recipe.count.mockResolvedValue(1 as never);
      prisma.recipe.findMany.mockResolvedValue([
        {
          id: RECIPE_ID,
          title: "Soup",
          kcalPerPortion: 1,
          basePortions: 1,
          timeMinutes: null,
          imageFileId: IMAGE,
          excerpt: "Hot soup",
          updatedAt: new Date(),
        },
      ] as never);
      const page = await service.list(OWNER, {});
      expect(
        prisma.recipe.findMany.mock.calls[0]![0]!.select,
      ).not.toHaveProperty("descriptionMd");
      expect(page.items[0]).not.toHaveProperty("descriptionMd");
      expect(page.items[0]).toMatchObject({
        excerpt: "Hot soup",
        thumbnailUrl: `/api/meals/recipes/${RECIPE_ID}/image?size=thumb&v=f1f1f1f1`,
      });
      expect(page.items[0]).not.toHaveProperty("imageFileId");
    });

    it("lets a duplicate share the image", async () => {
      prisma.recipe.findFirst.mockResolvedValue(
        recipeRow({ imageFileId: IMAGE }) as never,
      );
      prisma.recipe.create.mockResolvedValue(recipeRow() as never);
      await service.duplicate(OWNER, RECIPE_ID);
      expect(prisma.recipe.create.mock.calls[0]![0].data).toMatchObject({
        imageFileId: IMAGE,
      });
    });

    it("streams the image in the requested size", async () => {
      const stream = {
        body: {} as never,
        contentType: "image/webp",
        contentLength: 10,
      };
      prisma.recipe.findFirst.mockResolvedValue({
        imageFileId: IMAGE,
      } as never);
      files.stream.mockResolvedValue(stream);
      await expect(service.image(OWNER, RECIPE_ID, "thumb")).resolves.toBe(
        stream,
      );
      expect(files.stream).toHaveBeenCalledWith(IMAGE, "thumb");
      expect(prisma.recipe.findFirst).toHaveBeenCalledWith({
        where: { id: RECIPE_ID, ownerUserId: OWNER },
        select: { imageFileId: true },
      });
    });

    it.each([
      ["another user's recipe", null, undefined],
      ["a recipe without image", { imageFileId: null }, undefined],
      ["an image deleted in Files", { imageFileId: IMAGE }, null],
    ])("is a 404 for %s", async (_case, row, stream) => {
      prisma.recipe.findFirst.mockResolvedValue(row as never);
      files.stream.mockResolvedValue(stream as never);
      await expect(service.image(OWNER, RECIPE_ID, "full")).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
