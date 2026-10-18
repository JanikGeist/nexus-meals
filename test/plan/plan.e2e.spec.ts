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
const SLOT = "11111111-1111-4111-8111-111111111111";
const RECIPE = "33333333-3333-4333-8333-333333333333";

describe("Plan HTTP (e2e)", () => {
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
    prisma.planWeek.findUnique.mockResolvedValue(null);
    prisma.mealSlotTemplate.findMany.mockResolvedValue([]);
  });

  const http = () => request(app.getHttpServer());

  it("requires the forwarded identity", async () => {
    await http().get("/plan/weeks/2026/41").expect(401);
  });

  it("returns an unedited week", async () => {
    const res = await http()
      .get("/plan/weeks/2026/41")
      .set(IDENTITY)
      .expect(200);
    expect(res.body).toMatchObject({
      materialized: false,
      weekStart: "2026-10-05",
      slots: [],
      entries: [],
    });
  });

  it("is a 400 for a week that doesn't exist", async () => {
    await http().get("/plan/weeks/2027/53").set(IDENTITY).expect(400);
    await http().get("/plan/weeks/2026/0").set(IDENTITY).expect(400);
  });

  it("is a 404 for malformed week paths", async () => {
    await http().get("/plan/weeks/26/1").set(IDENTITY).expect(404);
    await http().get("/plan/weeks/2026/abc").set(IDENTITY).expect(404);
  });

  it.each([
    ["patch", "/plan/week-slots/not-a-uuid", { name: "x" }],
    ["delete", "/plan/week-slots/not-a-uuid", undefined],
    ["patch", "/plan/entries/not-a-uuid", { portions: 1 }],
    ["delete", "/plan/entries/not-a-uuid", undefined],
  ])(
    "answers %s %s with a 404 before any lookup (no inline pattern under Express 5)",
    async (method, path, body) => {
      prisma.planWeekSlot.findFirst.mockClear();
      prisma.planEntry.findFirst.mockClear();
      await http()
        [method as "get"](path)
        .set(IDENTITY)
        .send(body)
        .expect(404)
        .expect("Content-Type", /^application\/problem\+json/);
      expect(prisma.planWeekSlot.findFirst).not.toHaveBeenCalled();
      expect(prisma.planEntry.findFirst).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["day 0", { weekSlotId: SLOT, day: 0, recipeId: RECIPE, portions: 1 }],
    ["day 8", { weekSlotId: SLOT, day: 8, recipeId: RECIPE, portions: 1 }],
    ["0 portions", { weekSlotId: SLOT, day: 1, recipeId: RECIPE, portions: 0 }],
    [
      "21 portions",
      { weekSlotId: SLOT, day: 1, recipeId: RECIPE, portions: 21 },
    ],
    [
      "1.5 portions",
      { weekSlotId: SLOT, day: 1, recipeId: RECIPE, portions: 1.5 },
    ],
    [
      "a one-off above 10,000 kcal",
      { weekSlotId: SLOT, day: 1, oneOffName: "A", oneOffKcal: 10001 },
    ],
    [
      "an empty one-off name",
      { weekSlotId: SLOT, day: 1, oneOffName: "  ", oneOffKcal: 1 },
    ],
    [
      "a bad slot id",
      { weekSlotId: "x", day: 1, oneOffName: "A", oneOffKcal: 1 },
    ],
  ])("rejects %s", async (_label, body) => {
    await http().post("/plan/entries").set(IDENTITY).send(body).expect(400);
  });

  it("validates the clear day", async () => {
    await http()
      .delete("/plan/weeks/2026/41/entries?day=8")
      .set(IDENTITY)
      .expect(400);
    const res = await http()
      .delete("/plan/weeks/2026/41/entries?day=2")
      .set(IDENTITY)
      .expect(200);
    expect(res.body).toEqual({ removed: 0 });
  });

  it("validates the suggestions query", async () => {
    for (const q of [
      "",
      "?day=1",
      "?day=0&slotPosition=0",
      "?day=1&slotPosition=8",
    ]) {
      await http()
        .get(`/plan/weeks/2026/41/suggestions${q}`)
        .set(IDENTITY)
        .expect(400);
    }
  });

  it("suggests nothing without meals at that position", async () => {
    await http()
      .get("/plan/weeks/2026/41/suggestions?day=1&slotPosition=0")
      .set(IDENTITY)
      .expect(400);
  });

  it("materializing without meals is a 409 NO_SLOTS", async () => {
    const res = await http()
      .put("/plan/weeks/2026/41")
      .set(IDENTITY)
      .expect(409);
    expect(res.body.type).toBe(
      "https://nexusofconstructs.de/problems/no-slots",
    );
  });
});
