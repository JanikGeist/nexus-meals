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

  describe("the AI day, entry and suggestion routes", () => {
    const ENTRY = "55555555-5555-4555-8555-555555555555";
    const LUNCH = "11111111-1111-4111-8111-111111111111";
    const SNACK = "22222222-2222-4222-8222-222222222222";

    // 2026-10-20 is a Tuesday (day 2) of 2026-W43.
    const openWeek = () => {
      prisma.planWeek.findUnique.mockResolvedValue({ id: "w1" } as never);
      prisma.planWeekSlot.findMany.mockResolvedValue([
        { id: LUNCH, name: "Lunch", kcalTarget: 700, position: 0 },
        { id: SNACK, name: "Snack", kcalTarget: 200, position: 1 },
      ] as never);
      prisma.planEntry.findMany.mockResolvedValue([
        {
          id: "e-snack",
          weekSlotId: SNACK,
          day: 2,
          position: 0,
          recipeId: null,
          portions: null,
          oneOffName: "Apple",
          oneOffKcal: 80,
          recipe: null,
        },
        {
          id: "e-pizza",
          weekSlotId: LUNCH,
          day: 2,
          position: 0,
          recipeId: RECIPE,
          portions: 2,
          oneOffName: null,
          oneOffKcal: null,
          recipe: { title: "Pizza", kcalPerPortion: 450 },
        },
        {
          id: "e-other-day",
          weekSlotId: LUNCH,
          day: 3,
          position: 0,
          recipeId: null,
          portions: null,
          oneOffName: "Soup",
          oneOffKcal: 300,
          recipe: null,
        },
      ] as never);
    };

    it("require the forwarded identity", async () => {
      await http().get("/plan/days/2026-10-20").expect(401);
      await http().delete("/plan/days/2026-10-20/entries").expect(401);
      await http().get(`/plan/entries/${ENTRY}`).expect(401);
      await http().get("/plan/week/suggestions?date=2026-10-20").expect(401);
    });

    it("GET /plan/days/:date lists the day's entries in meal order with a summary", async () => {
      openWeek();
      const res = await http()
        .get("/plan/days/2026-10-20")
        .set(IDENTITY)
        .expect(200);
      expect(res.body).toMatchObject({
        date: "2026-10-20",
        weekday: "Tuesday",
        title: "Tuesday 2026-10-20",
        entryCount: 2,
        kcal: 980,
        summary: "Lunch: Pizza x2 (900 kcal); Snack: Apple (80 kcal)",
      });
      expect(res.body.entries.map((e: { id: string }) => e.id)).toEqual([
        "e-pizza",
        "e-snack",
      ]);
      expect(res.body.entries[0]).toMatchObject({
        slotName: "Lunch",
        date: "2026-10-20",
        weekday: "Tuesday",
      });
    });

    it("GET /plan/days/:date of an unplanned week is empty", async () => {
      const res = await http()
        .get("/plan/days/2026-10-20")
        .set(IDENTITY)
        .expect(200);
      expect(res.body).toMatchObject({
        entryCount: 0,
        kcal: 0,
        summary: "Nothing planned",
        entries: [],
      });
    });

    it.each(["2026-02-30", "abc", "20.10.2026", "0000-01-01", "9999-12-31"])(
      "the day routes answer 400 for the date %s",
      async (date) => {
        const get = await http()
          .get(`/plan/days/${date}`)
          .set(IDENTITY)
          .expect(400);
        expect(get.headers["content-type"]).toContain(
          "application/problem+json",
        );
        await http()
          .delete(`/plan/days/${date}/entries`)
          .set(IDENTITY)
          .expect(400);
      },
    );

    it("DELETE /plan/days/:date/entries removes only that weekday of that week", async () => {
      prisma.planWeek.findUnique.mockResolvedValue({ id: "w1" } as never);
      prisma.planEntry.deleteMany.mockResolvedValue({ count: 2 });
      const res = await http()
        .delete("/plan/days/2026-10-20/entries")
        .set(IDENTITY)
        .expect(200);
      expect(res.body).toEqual({ removed: 2 });
      expect(prisma.planEntry.deleteMany).toHaveBeenCalledWith({
        where: { weekSlot: { weekId: "w1" }, day: 2 },
      });
    });

    it("DELETE /plan/days/:date/entries of a week nobody planned removes nothing", async () => {
      const res = await http()
        .delete("/plan/days/2026-10-20/entries")
        .set(IDENTITY)
        .expect(200);
      expect(res.body).toEqual({ removed: 0 });
    });

    it("GET /plan/entries/:id names the meal and the day; someone else's is a 404", async () => {
      prisma.planEntry.findFirst.mockResolvedValueOnce({
        id: ENTRY,
        weekSlotId: LUNCH,
        day: 5,
        position: 0,
        recipeId: RECIPE,
        portions: 1,
        oneOffName: null,
        oneOffKcal: null,
        recipe: { title: "Pizza", kcalPerPortion: 450 },
        weekSlot: { name: "Lunch", week: { isoYear: 2026, isoWeek: 43 } },
      } as never);
      const res = await http()
        .get(`/plan/entries/${ENTRY}`)
        .set(IDENTITY)
        .expect(200);
      expect(res.body).toMatchObject({
        id: ENTRY,
        title: "Pizza",
        kind: "RECIPE",
        slotName: "Lunch",
        day: 5,
        date: "2026-10-23",
        weekday: "Friday",
        portions: 1,
        kcal: 450,
      });
      expect(prisma.planEntry.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: ENTRY,
            weekSlot: { week: { ownerUserId: "sub-owner" } },
          },
        }),
      );
      prisma.planEntry.findFirst.mockResolvedValueOnce(null);
      await http().get(`/plan/entries/${ENTRY}`).set(IDENTITY).expect(404);
      await http().get("/plan/entries/not-a-uuid").set(IDENTITY).expect(404);
    });

    it.each([
      { portions: null },
      { day: null },
      { weekSlotId: null },
      { oneOffName: null },
      { day: 8 },
      { portions: 21 },
      { portions: 1.5 },
      { weekSlotId: "x" },
    ])("PATCH /plan/entries/:id with %j is a 400", async (body) => {
      await http()
        .patch(`/plan/entries/${ENTRY}`)
        .set(IDENTITY)
        .send(body)
        .expect(400);
    });

    it("PATCH /plan/entries/:id changes only what is sent", async () => {
      prisma.planEntry.findFirst.mockResolvedValue({
        id: ENTRY,
        weekSlotId: LUNCH,
        day: 5,
        recipeId: RECIPE,
        weekSlot: { weekId: "w1" },
      } as never);
      prisma.$transaction.mockImplementation(((fn: (tx: unknown) => unknown) =>
        fn(prisma)) as never);
      prisma.planEntry.findMany.mockResolvedValue([{ id: ENTRY }] as never);
      prisma.planEntry.findUniqueOrThrow.mockResolvedValue({
        id: ENTRY,
        weekSlotId: LUNCH,
        day: 4,
        position: 0,
        recipeId: RECIPE,
        portions: 2,
        oneOffName: null,
        oneOffKcal: null,
        recipe: { title: "Curry", kcalPerPortion: 500 },
      } as never);
      const res = await http()
        .patch(`/plan/entries/${ENTRY}`)
        .set(IDENTITY)
        .send({ day: 4 })
        .expect(200);
      expect(res.body).toMatchObject({ day: 4, title: "Curry" });
      expect(prisma.planEntry.update).toHaveBeenCalledWith({
        where: { id: ENTRY },
        data: {},
      });
    });

    describe("GET /plan/week/suggestions", () => {
      it.each([
        "",
        "?day=1&slotPosition=0",
        "?date=2026-10-20",
        "?date=2026-10-20&isoYear=2026&isoWeek=43&day=1&slotPosition=0",
        "?date=2026-10-20&day=0&slotPosition=0",
        "?date=2026-10-20&day=1&slotPosition=8",
        "?date=2026-10-20&day=1&slotPosition=0&x=1",
        "?date=null&day=1&slotPosition=0",
      ])("%s is a 400", async (q) => {
        const res = await http()
          .get(`/plan/week/suggestions${q}`)
          .set(IDENTITY)
          .expect(400);
        expect(res.headers["content-type"]).toContain(
          "application/problem+json",
        );
      });

      it("takes the week as a date or as isoYear + isoWeek", async () => {
        openWeek();
        prisma.recipe.findMany.mockResolvedValue([
          { id: RECIPE, title: "Pizza", kcalPerPortion: 700 },
        ] as never);
        for (const week of ["date=2026-10-20", "isoYear=2026&isoWeek=43"]) {
          const res = await http()
            .get(`/plan/week/suggestions?${week}&day=2&slotPosition=0`)
            .set(IDENTITY)
            .expect(200);
          expect(res.body).toMatchObject({
            items: [expect.objectContaining({ recipeId: RECIPE })],
          });
          expect(res.body.targetKcal).toEqual(expect.any(Number));
        }
      });

      it("answers 400 for a meal that doesn't exist", async () => {
        await http()
          .get("/plan/week/suggestions?date=2026-10-20&day=1&slotPosition=0")
          .set(IDENTITY)
          .expect(400);
      });
    });
  });
});
