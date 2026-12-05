import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import request = require("supertest");
import { AppModule } from "../../src/app.module";
import { configureApp } from "../../src/app.setup";
import { PrismaService } from "../../src/prisma/prisma.service";
import { OIDC_CONFIG } from "@nexusofconstructs/authz";
import {
  createTestOidc,
  type TestOidc,
} from "@nexusofconstructs/authz/testing";

const SUB = "11111111-1111-1111-1111-111111111111";
let USER: Record<string, string>;
let ADMIN: Record<string, string>;
let oidc: TestOidc;

// Signed by a local test issuer, verified for real by the guard (TKT-126); the
// roles come from the token, not from X-Auth-Request-Groups.
beforeAll(async () => {
  oidc = await createTestOidc();
  const identity = (roles: string[]) =>
    oidc.headers({ userId: SUB, email: "u@example.com", username: "u", roles });
  USER = await identity(["ROLE_USER"]);
  ADMIN = await identity(["ROLE_ADMIN", "ROLE_USER"]);
});
const ID = "0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b";

describe("Ingredients HTTP (e2e)", () => {
  let app: NestExpressApplication;
  let prisma: DeepMockProxy<PrismaService>;

  beforeAll(async () => {
    prisma = mockDeep<PrismaService>();
    prisma.ingredient.findMany.mockResolvedValue([]);
    prisma.recipeIngredient.findMany.mockResolvedValue([]);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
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

  it("lists the unit codes with their dimension", async () => {
    const res = await request(app.getHttpServer())
      .get("/units")
      .set(USER)
      .expect(200);
    expect(res.body).toHaveLength(14);
    expect(res.body[1]).toEqual({ code: "KG", dimension: "MASS" });
    expect(res.body[13]).toEqual({ code: "CUP", dimension: null });
  });

  it("serves /ingredients/mine without taking 'mine' for an id", async () => {
    await request(app.getHttpServer())
      .get("/ingredients/mine")
      .set(USER)
      .expect(200);
  });

  it.each([
    ["an unknown scope", "/ingredients?scope=theirs"],
    ["a limit over 50", "/ingredients?limit=51"],
  ])("rejects %s", async (_case, url) => {
    await request(app.getHttpServer()).get(url).set(USER).expect(400);
  });

  it.each([
    ["a blank name", { name: "  " }],
    ["a name over 120 characters", { name: "x".repeat(121) }],
    ["an unknown unit", { name: "Tofu", defaultUnit: "OUNCE" }],
  ])("rejects a private ingredient with %s", async (_case, body) => {
    await request(app.getHttpServer())
      .post("/ingredients")
      .set(USER)
      .send(body)
      .expect(400);
  });

  it("rejects a null name on PATCH", async () => {
    await request(app.getHttpServer())
      .patch(`/ingredients/${ID}`)
      .set(USER)
      .send({ name: null })
      .expect(400);
  });

  it("requires a UUID to replace with", async () => {
    await request(app.getHttpServer())
      .post(`/ingredients/${ID}/replace`)
      .set(USER)
      .send({ globalIngredientId: "onion" })
      .expect(400);
  });

  it("forbids the admin catalog to non-admins", async () => {
    const server = app.getHttpServer();
    await request(server).get("/admin/ingredients").set(USER).expect(403);
    await request(server)
      .post("/admin/ingredients")
      .set(USER)
      .send({ nameDe: "a", nameEn: "b" })
      .expect(403);
    await request(server)
      .patch(`/admin/ingredients/${ID}`)
      .set(USER)
      .send({ nameEn: "b" })
      .expect(403);
    await request(server).get("/admin/ingredients").expect(401);
  });

  it("serves the admin catalog to admins", async () => {
    const res = await request(app.getHttpServer())
      .get("/admin/ingredients")
      .set(ADMIN)
      .expect(200);
    expect(res.body).toEqual({ items: [], total: 0, page: 1, pageSize: 50 });
  });

  it("requires both names to create a global ingredient", async () => {
    await request(app.getHttpServer())
      .post("/admin/ingredients")
      .set(ADMIN)
      .send({ nameDe: "Lauch" })
      .expect(400);
  });

  it("answers an admin PATCH with a malformed ingredient id with a 404 before any lookup", async () => {
    prisma.ingredient.findUnique.mockClear();
    await request(app.getHttpServer())
      .patch("/admin/ingredients/not-a-uuid")
      .set(ADMIN)
      .send({ nameEn: "b" })
      .expect(404)
      .expect("Content-Type", /^application\/problem\+json/);
    expect(prisma.ingredient.findUnique).not.toHaveBeenCalled();
  });
});
