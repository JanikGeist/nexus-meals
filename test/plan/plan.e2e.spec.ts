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

  describe("the AI week routes", () => {
    it("require the forwarded identity", async () => {
      await http().get("/plan/week?date=2026-10-07").expect(401);
      await http().post("/plan/week/open").send({}).expect(401);
    });

    it("GET /plan/week takes a date and returns the week with from and to", async () => {
      const res = await http()
        .get("/plan/week?date=2026-10-11")
        .set(IDENTITY)
        .expect(200);
      expect(res.body).toMatchObject({
        isoYear: 2026,
        isoWeek: 41,
        weekStart: "2026-10-05",
        from: "2026-10-05",
        to: "2026-10-11",
      });
    });

    it.each([
      ["2025-12-29", 2026, 1, "2025-12-29", "2026-01-04"],
      ["2026-12-31", 2026, 53, "2026-12-28", "2027-01-03"],
    ])("maps %s to %i-W%i", async (date, isoYear, isoWeek, from, to) => {
      const res = await http()
        .get(`/plan/week?date=${date}`)
        .set(IDENTITY)
        .expect(200);
      expect(res.body).toMatchObject({ isoYear, isoWeek, from, to });
    });

    it("GET /plan/week takes isoYear and isoWeek", async () => {
      const res = await http()
        .get("/plan/week?isoYear=2026&isoWeek=53")
        .set(IDENTITY)
        .expect(200);
      expect(res.body).toMatchObject({ from: "2026-12-28", to: "2027-01-03" });
    });

    it.each([
      "",
      "?date=2026-10-07&isoYear=2026&isoWeek=41",
      "?date=2026-10-07&isoYear=2026",
      "?isoYear=2026",
      "?isoWeek=41",
      "?date=2026-02-30",
      "?date=07.10.2026",
      "?isoYear=abc&isoWeek=1",
      "?isoYear=2026&isoWeek=1.5",
      "?isoYear=2027&isoWeek=53",
      "?isoYear=2026&isoWeek=0",
      "?date=2026-10-07&x=1",
      "?date=0000-01-01",
      "?date=9999-12-31",
      "?isoYear=1999&isoWeek=52",
      "?isoYear=2026&isoWeek=54",
    ])("GET /plan/week%s is a 400 Problem Details", async (query) => {
      const res = await http()
        .get(`/plan/week${query}`)
        .set(IDENTITY)
        .expect(400);
      expect(res.headers["content-type"]).toContain("application/problem+json");
      expect(res.body.status).toBe(400);
    });

    it.each([
      { date: null },
      { isoYear: null, isoWeek: 41 },
      { isoYear: 2026, isoWeek: null },
      { date: "0000-01-01" },
      { date: "0000-01-02" },
      { date: "9999-12-31" },
      { isoYear: 2026.5, isoWeek: 1 },
      { isoYear: 1999, isoWeek: 52 },
      { isoYear: 2026, isoWeek: 54 },
      { date: "2026-10-07", isoYear: 2026, isoWeek: 41 },
      {},
    ])(
      "POST /plan/week/open with %j is a 400 Problem Details",
      async (body) => {
        const res = await http()
          .post("/plan/week/open")
          .set(IDENTITY)
          .send(body)
          .expect(400);
        expect(res.headers["content-type"]).toContain(
          "application/problem+json",
        );
        expect(res.body.status).toBe(400);
      },
    );

    it("the path routes still work and also return from and to", async () => {
      const res = await http()
        .get("/plan/weeks/2026/41")
        .set(IDENTITY)
        .expect(200);
      expect(res.body).toMatchObject({ from: "2026-10-05", to: "2026-10-11" });
    });

    it("POST /plan/week/open takes the week in the body (a 409 without meals)", async () => {
      for (const body of [
        { date: "2026-10-07" },
        { isoYear: 2026, isoWeek: 41 },
      ]) {
        const res = await http()
          .post("/plan/week/open")
          .set(IDENTITY)
          .send(body)
          .expect(409);
        expect(res.body.type).toBe(
          "https://nexusofconstructs.de/problems/no-slots",
        );
      }
    });

    it("POST /plan/week/open answers 200 for a week", async () => {
      prisma.planWeek.findUnique.mockResolvedValueOnce({ id: "w" } as never);
      prisma.planWeekSlot.findMany.mockResolvedValueOnce([]);
      prisma.planEntry.findMany.mockResolvedValueOnce([]);
      const res = await http()
        .post("/plan/week/open")
        .set(IDENTITY)
        .send({ date: "2026-12-31" })
        .expect(200);
      expect(res.body).toMatchObject({
        materialized: true,
        isoYear: 2026,
        isoWeek: 53,
        from: "2026-12-28",
        to: "2027-01-03",
      });
    });

    it.each([
      {},
      { date: "2026-10-07", isoYear: 2026, isoWeek: 41 },
      { isoYear: 2026 },
      { date: "2026-13-01" },
      { isoYear: "2026", isoWeek: "41" },
      { isoYear: 2026, isoWeek: 54 },
      { date: "2026-10-07", extra: true },
    ])("POST /plan/week/open with %j is a 400", async (body) => {
      const res = await http()
        .post("/plan/week/open")
        .set(IDENTITY)
        .send(body)
        .expect(400);
      expect(res.headers["content-type"]).toContain("application/problem+json");
    });
  });
});
