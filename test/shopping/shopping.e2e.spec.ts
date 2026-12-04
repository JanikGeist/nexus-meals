import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import request = require("supertest");
import { AppModule } from "../../src/app.module";
import { configureApp } from "../../src/app.setup";
import { PrismaService } from "../../src/prisma/prisma.service";
import { OIDC_CONFIG } from "@janikgeist/nexus-authz";
import { createTestOidc, type TestOidc } from "@janikgeist/nexus-authz/testing";

let IDENTITY: Record<string, string>;
let oidc: TestOidc;

// Signed by a local test issuer, verified for real by the guard (TKT-126).
beforeAll(async () => {
  oidc = await createTestOidc();
  IDENTITY = await oidc.headers({
    userId: "sub-owner",
    email: "u@example.com",
    username: "u",
    roles: ["ROLE_USER"],
  });
});
const ONION = "11111111-1111-4111-8111-111111111111";

describe("Shopping HTTP (e2e)", () => {
  let app: NestExpressApplication;
  let prisma: DeepMockProxy<PrismaService>;

  beforeAll(async () => {
    prisma = mockDeep<PrismaService>();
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

  beforeEach(() => {
    prisma.shoppingLine.findMany.mockResolvedValue([]);
    prisma.shoppingList.findUnique.mockResolvedValue(null);
  });

  const http = () => request(app.getHttpServer());

  it("requires the forwarded identity", async () => {
    await http().get("/shopping").expect(401);
  });

  it("returns an empty list", async () => {
    const res = await http().get("/shopping").set(IDENTITY).expect(200);
    expect(res.body).toEqual({ lines: [], counts: { total: 0, ticked: 0 } });
  });

  it.each([
    ["a bad unit", { ingredientId: ONION, amount: "1", unit: "STONE" }],
    ["a zero amount", { ingredientId: ONION, amount: "0", unit: "G" }],
    ["4 decimals", { ingredientId: ONION, amount: "0.1234", unit: "G" }],
    ["a bad ingredient id", { ingredientId: "x" }],
    ["empty text", { text: "  " }],
    ["121 characters", { text: "x".repeat(121) }],
  ])("rejects an item with %s", async (_label, body) => {
    await http().post("/shopping/items").set(IDENTITY).send(body).expect(400);
  });

  it("clear and remove-ticked answer with a count", async () => {
    expect(
      (await http().delete("/shopping/lines").set(IDENTITY).expect(200)).body,
    ).toEqual({ removed: 0 });
    expect(
      (await http().post("/shopping/remove-ticked").set(IDENTITY).expect(200))
        .body,
    ).toEqual({ removed: 0 });
  });

  it.each([
    ["no days", "?isoYear=2026&isoWeek=41"],
    ["day 8", "?isoYear=2026&isoWeek=41&days=1,8"],
    ["a repeated day", "?isoYear=2026&isoWeek=41&days=1,1"],
    ["no week", "?days=1"],
    ["a date and a week", "?date=2026-10-20&isoYear=2026&isoWeek=43&days=1"],
    ["a bad date", "?date=2026-02-30&days=1"],
    ["only a year", "?isoYear=2026&days=1"],
  ])("plan candidates: rejects %s", async (_label, q) => {
    await http().get(`/shopping/plan-candidates${q}`).set(IDENTITY).expect(400);
  });

  it("plan candidates: the week can be given as any date inside it", async () => {
    prisma.planEntry.findMany.mockResolvedValue([]);
    for (const q of [
      "date=2026-10-20&days=1,2",
      "isoYear=2026&isoWeek=43&days=1,2",
    ]) {
      const res = await http()
        .get(`/shopping/plan-candidates?${q}`)
        .set(IDENTITY)
        .expect(200);
      expect(res.body).toEqual({ recipes: [], oneOffs: [] });
      expect(prisma.planEntry.findMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            day: { in: [1, 2] },
            weekSlot: {
              week: {
                ownerUserId: expect.any(String),
                isoYear: 2026,
                isoWeek: 43,
              },
            },
          }),
        }),
      );
    }
  });

  it.each([
    ["no entries", { entryIds: [], portions: [] }],
    [
      "101 portions",
      { entryIds: [ONION], portions: [{ recipeId: ONION, portions: 101 }] },
    ],
    [
      "negative portions",
      { entryIds: [ONION], portions: [{ recipeId: ONION, portions: -1 }] },
    ],
    ["a bad entry id", { entryIds: ["x"], portions: [] }],
  ])("add from plan: rejects %s", async (_label, body) => {
    await http()
      .post("/shopping/add-from-plan")
      .set(IDENTITY)
      .send(body)
      .expect(400);
  });

  it("404s a malformed line id", async () => {
    await http()
      .patch("/shopping/lines/nope")
      .set(IDENTITY)
      .send({ ticked: true })
      .expect(404);
  });
});
