import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import request = require("supertest");
import { AppModule } from "../../src/app.module";
import { configureApp } from "../../src/app.setup";
import { Readable } from "stream";
import { FilesClient } from "../../src/files/files.client";
import { PrismaService } from "../../src/prisma/prisma.service";
import { MY_STOCK, ONION, OWNER, RECIPE_ID, recipeRow } from "./fixtures";
import { OIDC_CONFIG } from "@nexusofconstructs/authz";
import {
  createTestOidc,
  type TestOidc,
} from "@nexusofconstructs/authz/testing";

let IDENTITY: Record<string, string>;
let oidc: TestOidc;

// Signed by a local test issuer, verified for real by the guard (TKT-126).
beforeAll(async () => {
  oidc = await createTestOidc();
  IDENTITY = await oidc.headers({
    userId: OWNER,
    email: "u@example.com",
    username: "u",
    roles: ["ROLE_USER"],
  });
});

const VALID = {
  title: "Onion soup",
  basePortions: 4,
  kcalPerPortion: 320,
  ingredients: [{ ingredientId: ONION, amount: "0.5", unit: "KG" }],
  steps: ["Simmer."],
};

describe("Recipes HTTP (e2e)", () => {
  let app: NestExpressApplication;
  let prisma: DeepMockProxy<PrismaService>;
  let files: DeepMockProxy<FilesClient>;

  beforeAll(async () => {
    prisma = mockDeep<PrismaService>();
    files = mockDeep<FilesClient>();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(FilesClient)
      .useValue(files)
      .overrideProvider(OIDC_CONFIG)
      .useValue(oidc.config)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    prisma.ingredient.findMany.mockReset();
    prisma.recipe.create.mockReset();
    prisma.recipe.findFirst.mockReset();
    // Every requested ingredient is usable unless a test says otherwise.
    prisma.ingredient.findMany.mockImplementation(((args: {
      where: { id: { in: string[] } };
    }) => Promise.resolve(args.where.id.in.map((id) => ({ id })))) as never);
    prisma.recipe.create.mockResolvedValue(recipeRow() as never);
  });

  const post = (body: unknown) =>
    request(app.getHttpServer())
      .post("/recipes")
      .set(IDENTITY)
      .send(body as object);

  it("requires the forwarded identity", async () => {
    await request(app.getHttpServer()).get("/recipes").expect(401);
  });

  it("creates a valid recipe and returns amounts as strings", async () => {
    const res = await post(VALID).expect(201);
    expect(res.body.ingredients[0]).toMatchObject({
      amount: "0.5",
      unit: "KG",
      scope: "GLOBAL",
    });
  });

  describe("POST /recipes/text-only (the AI connector's recipe_create)", () => {
    const textOnly = (body: unknown) =>
      request(app.getHttpServer())
        .post("/recipes/text-only")
        .set(IDENTITY)
        .send(body as object);

    it("requires the forwarded identity", async () => {
      await request(app.getHttpServer())
        .post("/recipes/text-only")
        .send(VALID)
        .expect(401);
    });

    it("creates a recipe without a cover", async () => {
      const res = await textOnly(VALID).expect(201);
      expect(res.body.ingredients[0]).toMatchObject({ amount: "0.5" });
      const data = prisma.recipe.create.mock.calls[0]![0].data;
      expect(data).toMatchObject({ ownerUserId: OWNER, title: "Onion soup" });
      expect(data.imageFileId ?? null).toBeNull();
      expect(files.describe).not.toHaveBeenCalled();
    });

    it("rejects imageFileId as an unknown field", async () => {
      await textOnly({ ...VALID, imageFileId: ONION }).expect(400);
      await textOnly({ ...VALID, imageFileId: null }).expect(400);
      expect(prisma.recipe.create).not.toHaveBeenCalled();
    });

    it.each([
      ["no title", { title: undefined }],
      ["an empty title", { title: "  " }],
      ["no kcal", { kcalPerPortion: undefined }],
      ["zero portions", { basePortions: 0 }],
      [
        "an amount without a unit",
        { ingredients: [{ ingredientId: ONION, amount: "250" }] },
      ],
      ["an unknown field", { rating: 5 }],
    ])("validates like the web route: %s", async (_case, change) => {
      await textOnly({ ...VALID, ...change }).expect(400);
      expect(prisma.recipe.create).not.toHaveBeenCalled();
    });

    it("the web route still takes imageFileId", async () => {
      await post({ ...VALID, imageFileId: undefined }).expect(201);
    });
  });

  it.each([
    ["amount 0", { amount: 0, unit: "G" }],
    ["a negative amount", { amount: "-1", unit: "G" }],
    ["more than 3 decimals", { amount: "0.1234", unit: "G" }],
    ["an amount without a unit", { amount: "250" }],
    ["an unknown unit", { amount: "1", unit: "OUNCE" }],
    ["a malformed ingredient id", { ingredientId: "onion" }],
  ])("rejects a line with %s", async (_case, line) => {
    await post({
      ...VALID,
      ingredients: [{ ingredientId: ONION, ...line }],
    }).expect(400);
    expect(prisma.recipe.create).not.toHaveBeenCalled();
  });

  it("says why an amount without a unit is rejected", async () => {
    const res = await post({
      ...VALID,
      ingredients: [{ ingredientId: ONION, amount: "250" }],
    }).expect(400);
    expect(res.body.errors).toEqual([
      {
        field: "ingredients[0].amount",
        message: "unit is required when amount is set",
      },
    ]);
  });

  it("accepts a unit without an amount, and a numeric amount", async () => {
    await post({
      ...VALID,
      ingredients: [
        { ingredientId: ONION, unit: "PINCH" },
        { ingredientId: ONION, amount: 0.25, unit: "TSP" },
      ],
    }).expect(201);
  });

  it.each([
    ["a blank title", { title: "   " }],
    ["a title over 200 characters", { title: "x".repeat(201) }],
    ["0 portions", { basePortions: 0 }],
    ["kcal over 5000", { kcalPerPortion: 5001 }],
    ["fractional kcal", { kcalPerPortion: 1.5 }],
    ["negative time", { timeMinutes: -1 }],
    ["an empty step", { steps: ["  "] }],
    ["51 steps", { steps: Array.from({ length: 51 }, () => "Stir.") }],
    [
      "101 lines",
      {
        ingredients: Array.from({ length: 101 }, () => ({
          ingredientId: ONION,
        })),
      },
    ],
    [
      "a description over 20,000 characters",
      { descriptionMd: "x".repeat(20_001) },
    ],
    ["an unknown field", { rating: 5 }],
  ])("rejects %s", async (_case, patch) => {
    await post({ ...VALID, ...patch }).expect(400);
  });

  it("saves the largest allowed recipe (no 413)", async () => {
    await post({
      ...VALID,
      descriptionMd: "ü".repeat(20_000),
      steps: Array.from({ length: 50 }, () => "ü".repeat(4_000)),
      ingredients: Array.from({ length: 100 }, () => ({
        ingredientId: ONION,
        amount: "1234567.125",
        unit: "G",
        note: "n".repeat(200),
      })),
    }).expect(201);
  });

  it("rejects another user's private ingredient with 400", async () => {
    prisma.ingredient.findMany.mockResolvedValue([{ id: ONION }] as never);
    prisma.recipe.findFirst.mockResolvedValue(recipeRow() as never);
    const res = await request(app.getHttpServer())
      .put(`/recipes/${RECIPE_ID}`)
      .set(IDENTITY)
      .send({
        ...VALID,
        ingredients: [{ ingredientId: ONION }, { ingredientId: MY_STOCK }],
      })
      .expect(400);
    expect(res.body.detail).toBe(`Unknown ingredient(s): ${MY_STOCK}`);
  });

  it("is a 404 for a recipe the caller doesn't own", async () => {
    prisma.recipe.findFirst.mockResolvedValue(null);
    const server = app.getHttpServer();
    await request(server)
      .get(`/recipes/${RECIPE_ID}`)
      .set(IDENTITY)
      .expect(404);
    await request(server)
      .put(`/recipes/${RECIPE_ID}`)
      .set(IDENTITY)
      .send(VALID)
      .expect(404);
    await request(server)
      .delete(`/recipes/${RECIPE_ID}`)
      .set(IDENTITY)
      .expect(404);
    await request(server)
      .post(`/recipes/${RECIPE_ID}/duplicate`)
      .set(IDENTITY)
      .expect(404);
  });

  it("is a 404 for an id that isn't a UUID", async () => {
    await request(app.getHttpServer())
      .get("/recipes/not-a-uuid")
      .set(IDENTITY)
      .expect(404);
    expect(prisma.recipe.findFirst).not.toHaveBeenCalled();
  });

  describe("PATCH /recipes/:id", () => {
    const patch = (body: unknown) =>
      request(app.getHttpServer())
        .patch(`/recipes/${RECIPE_ID}`)
        .set(IDENTITY)
        .send(body as object);

    beforeEach(() => {
      prisma.recipe.findFirst.mockResolvedValue(recipeRow() as never);
      prisma.recipe.update.mockReset();
      prisma.recipe.update.mockResolvedValue(recipeRow() as never);
      prisma.$transaction.mockImplementation(((fn: (tx: unknown) => unknown) =>
        fn(prisma)) as never);
    });

    afterEach(() => {
      prisma.$transaction.mockReset();
    });

    it("changes the fields sent", async () => {
      await patch({ basePortions: 6, kcalPerPortion: 300 }).expect(200);
      expect(prisma.recipe.update.mock.calls[0]![0].data).toEqual({
        basePortions: 6,
        kcalPerPortion: 300,
      });
    });

    it.each([
      ["a cover image", { imageFileId: ONION }],
      [
        "an amount without a unit",
        { ingredients: [{ ingredientId: ONION, amount: "1" }] },
      ],
      ["a cleared title", { title: null }],
      ["an empty title", { title: " " }],
    ])("rejects %s with 400", async (_label, body) => {
      await patch(body).expect(400);
      expect(prisma.recipe.update).not.toHaveBeenCalled();
    });
  });

  describe("recipe version (ifUpdatedAt)", () => {
    const UPDATED_AT = "2026-10-02T10:00:00.000Z";
    const send = (path: string, body: unknown) =>
      request(app.getHttpServer())
        .patch(`/recipes/${RECIPE_ID}${path}`)
        .set(IDENTITY)
        .send(body as object);

    beforeEach(() => {
      prisma.recipe.findFirst.mockResolvedValue(recipeRow() as never);
      prisma.recipe.update.mockReset();
      prisma.recipe.update.mockResolvedValue(recipeRow() as never);
      prisma.recipe.updateMany.mockReset();
      prisma.recipe.updateMany.mockResolvedValue({ count: 1 });
      prisma.$transaction.mockImplementation(((fn: (tx: unknown) => unknown) =>
        fn(prisma)) as never);
    });

    afterEach(() => {
      prisma.$transaction.mockReset();
    });

    it.each([
      ["PATCH /recipes/:id", "", { title: "New" }],
      ["PATCH /recipes/:id/details", "/details", { title: "New" }],
      ["PATCH /recipes/:id/content", "/content", { steps: ["Stir."] }],
    ])("%s refuses a stale ifUpdatedAt with 409", async (_r, path, body) => {
      prisma.recipe.updateMany.mockResolvedValue({ count: 0 });
      const res = await send(path, {
        ...body,
        ifUpdatedAt: "2026-10-01T00:00:00.000Z",
      }).expect(409);
      expect(res.headers["content-type"]).toContain("application/problem+json");
      expect(res.body).toMatchObject({
        type: "https://nexusofconstructs.de/problems/recipe-changed",
        title: "Recipe changed",
        status: 409,
        updatedAt: UPDATED_AT,
      });
      expect(prisma.recipe.update).not.toHaveBeenCalled();
    });

    it.each([
      ["PATCH /recipes/:id", "", { title: "New" }],
      ["PATCH /recipes/:id/details", "/details", { title: "New" }],
      ["PATCH /recipes/:id/content", "/content", { steps: ["Stir."] }],
    ])("%s applies a matching ifUpdatedAt", async (_r, path, body) => {
      await send(path, { ...body, ifUpdatedAt: UPDATED_AT }).expect(200);
      expect(prisma.recipe.updateMany.mock.calls[0]![0].where).toMatchObject({
        id: RECIPE_ID,
        ownerUserId: OWNER,
        updatedAt: new Date(UPDATED_AT),
      });
      expect(prisma.recipe.update).toHaveBeenCalledTimes(1);
    });

    it("PATCH /recipes/:id without ifUpdatedAt checks nothing", async () => {
      await send("", { title: "New" }).expect(200);
      expect(prisma.recipe.updateMany).not.toHaveBeenCalled();
    });

    it.each([
      ["PATCH /recipes/:id", "", { title: "New" }],
      ["PATCH /recipes/:id/details", "/details", { title: "New" }],
      ["PATCH /recipes/:id/content", "/content", { steps: ["Stir."] }],
    ])(
      "%s answers a null ifUpdatedAt with 400, not a false 409",
      async (_r, path, body) => {
        await send(path, { ...body, ifUpdatedAt: null }).expect(400);
        expect(prisma.recipe.updateMany).not.toHaveBeenCalled();
        expect(prisma.recipe.update).not.toHaveBeenCalled();
      },
    );

    it("/content requires ifUpdatedAt", async () => {
      await send("/content", { steps: ["Stir."] }).expect(400);
      expect(prisma.recipe.update).not.toHaveBeenCalled();
    });

    it("/content rejects a body that changes nothing", async () => {
      await send("/content", { ifUpdatedAt: UPDATED_AT }).expect(400);
      expect(prisma.recipe.update).not.toHaveBeenCalled();
    });

    it.each([
      ["ingredients", { ingredients: [] }],
      ["steps", { steps: ["x"] }],
      ["descriptionMd", { descriptionMd: "x" }],
      ["a cover image", { imageFileId: ONION }],
    ])("/details rejects %s", async (_label, body) => {
      await send("/details", { title: "New", ...body }).expect(400);
      expect(prisma.recipe.update).not.toHaveBeenCalled();
    });

    it("/content replaces description, lines and steps", async () => {
      await send("/content", {
        descriptionMd: "New *text*",
        ingredients: [{ ingredientId: ONION, amount: "1", unit: "KG" }],
        steps: ["Stir."],
        ifUpdatedAt: UPDATED_AT,
      }).expect(200);
      const data = prisma.recipe.update.mock.calls[0]![0].data;
      expect(data).toMatchObject({ descriptionMd: "New *text*" });
      expect(data.lines).toBeDefined();
      expect(data.steps).toBeDefined();
      expect(data).not.toHaveProperty("title");
    });

    it("/content is a 404 for a recipe the caller doesn't own", async () => {
      prisma.recipe.findFirst.mockResolvedValue(null);
      await send("/content", {
        steps: ["x"],
        ifUpdatedAt: UPDATED_AT,
      }).expect(404);
    });
  });

  it("deletes with 204", async () => {
    prisma.recipe.findFirst.mockResolvedValue(recipeRow() as never);
    await request(app.getHttpServer())
      .delete(`/recipes/${RECIPE_ID}`)
      .set(IDENTITY)
      .expect(204);
  });

  it("rejects bad list parameters", async () => {
    const server = app.getHttpServer();
    await request(server).get("/recipes?sort=kcal").set(IDENTITY).expect(400);
    await request(server).get("/recipes?page=0").set(IDENTITY).expect(400);
    await request(server)
      .get("/recipes?pageSize=101")
      .set(IDENTITY)
      .expect(400);
  });

  it("documents the recipe endpoints in OpenAPI", async () => {
    const res = await request(app.getHttpServer())
      .get("/openapi.json")
      .expect(200);
    expect(Object.keys(res.body.paths)).toEqual(
      expect.arrayContaining([
        "/recipes",
        "/recipes/{id}",
        "/recipes/{id}/duplicate",
      ]),
    );
  });

  describe("cover image route", () => {
    const IMAGE = "f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1";

    it("streams the thumbnail with type, length and private caching", async () => {
      prisma.recipe.findFirst.mockResolvedValue({
        imageFileId: IMAGE,
      } as never);
      files.stream.mockResolvedValue({
        body: Readable.from([Buffer.from("webp!")]),
        contentType: "image/webp",
        contentLength: 5,
      });

      const res = await request(app.getHttpServer())
        .get(`/recipes/${RECIPE_ID}/image?size=thumb&v=f1f1f1f1`)
        .set(IDENTITY)
        .expect(200);

      expect(files.stream).toHaveBeenLastCalledWith(IMAGE, "thumb");
      expect(res.headers["content-type"]).toBe("image/webp");
      expect(res.headers["content-length"]).toBe("5");
      expect(res.headers["cache-control"]).toBe("private, max-age=3600");
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(Buffer.from(res.body as Buffer).toString()).toBe("webp!");
    });

    it("defaults to the full image and is 404 without one", async () => {
      prisma.recipe.findFirst.mockResolvedValue({
        imageFileId: IMAGE,
      } as never);
      files.stream.mockResolvedValue(null);
      await request(app.getHttpServer())
        .get(`/recipes/${RECIPE_ID}/image`)
        .set(IDENTITY)
        .expect(404);
      expect(files.stream).toHaveBeenLastCalledWith(IMAGE, "full");
      prisma.recipe.findFirst.mockResolvedValue(null);
      await request(app.getHttpServer())
        .get(`/recipes/${RECIPE_ID}/image`)
        .set(IDENTITY)
        .expect(404);
    });

    it("rejects an unknown size and a malformed imageFileId", async () => {
      await request(app.getHttpServer())
        .get(`/recipes/${RECIPE_ID}/image?size=huge`)
        .set(IDENTITY)
        .expect(400);
      await post({ ...VALID, imageFileId: "cover.jpg" }).expect(400);
    });
  });
});
