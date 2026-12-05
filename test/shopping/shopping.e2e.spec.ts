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

  const LINE_ROW = (over: Record<string, unknown> = {}) => ({
    id: ONION,
    ingredientId: null,
    dimensionKey: null,
    quantity: null,
    text: "Kitchen roll",
    ticked: false,
    createdAt: new Date(),
    ingredient: null,
    sources: [],
    ...over,
  });

  it("GET /shopping/lines/:id returns the caller's line, scoped to the caller", async () => {
    prisma.shoppingLine.findFirst.mockResolvedValue(LINE_ROW() as never);
    const res = await http()
      .get(`/shopping/lines/${ONION}`)
      .set(IDENTITY)
      .expect(200);
    expect(res.body).toMatchObject({
      id: ONION,
      name: "Kitchen roll",
      ticked: false,
    });
    expect(prisma.shoppingLine.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: ONION, list: { ownerUserId: "sub-owner" } },
      }),
    );
  });

  it("GET /shopping/lines/:id is a 404 for someone else's or a malformed id", async () => {
    prisma.shoppingLine.findFirst.mockResolvedValue(null);
    await http().get(`/shopping/lines/${ONION}`).set(IDENTITY).expect(404);
    await http().get("/shopping/lines/nope").set(IDENTITY).expect(404);
    await http().get(`/shopping/lines/${ONION}`).expect(401);
  });

  it("GET /shopping/ticked counts the ticked lines and names them", async () => {
    prisma.shoppingLine.findMany.mockResolvedValue([
      LINE_ROW({ ticked: true }),
      LINE_ROW({ id: "b", text: "Milk", ticked: true }),
      LINE_ROW({ id: "c", text: "Bread" }),
    ] as never);
    const res = await http().get("/shopping/ticked").set(IDENTITY).expect(200);
    expect(res.body).toEqual({
      title: "2 ticked lines",
      summary: "Kitchen roll, Milk",
      count: 2,
    });
  });

  it("GET /shopping/ticked on an empty list says 0 and shortens long names", async () => {
    expect(
      (await http().get("/shopping/ticked").set(IDENTITY).expect(200)).body,
    ).toEqual({ title: "0 ticked lines", summary: "", count: 0 });
    prisma.shoppingLine.findMany.mockResolvedValue([
      LINE_ROW({ text: "x".repeat(120), ticked: true }),
      LINE_ROW({ id: "b", text: "y".repeat(120), ticked: true }),
    ] as never);
    const res = await http().get("/shopping/ticked").set(IDENTITY).expect(200);
    expect(res.body.summary).toHaveLength(200);
    expect(res.body.summary.endsWith("…")).toBe(true);
    await http().get("/shopping/ticked").expect(401);
  });

  it("GET /shopping/ticked cuts the summary by character, never inside a surrogate pair", async () => {
    // 198 characters, then an emoji: it starts at code unit 198, so a cut
    // at 199 code units would leave only its high surrogate
    prisma.shoppingLine.findMany.mockResolvedValue([
      LINE_ROW({ text: "x".repeat(198) + "😀" + "y".repeat(50), ticked: true }),
    ] as never);
    const res = await http().get("/shopping/ticked").set(IDENTITY).expect(200);
    const summary: string = res.body.summary;
    expect(summary).not.toMatch(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/,
    );
    expect(summary.endsWith("😀…")).toBe(true);
    expect(Array.from(summary)).toHaveLength(200);
  });

  describe("POST /shopping/ticked/remove", () => {
    const post = (body?: unknown) => {
      const req = http().post("/shopping/ticked/remove").set(IDENTITY);
      return body === undefined ? req : req.send(body as object);
    };
    const withList = (ticked: number) => {
      prisma.shoppingList.findUnique.mockResolvedValue({ id: "l1" } as never);
      prisma.$transaction.mockImplementationOnce(((
        fn: (tx: unknown) => unknown,
      ) => fn(prisma)) as never);
      prisma.shoppingLine.count.mockResolvedValue(ticked);
      prisma.shoppingLine.deleteMany.mockClear();
      prisma.shoppingLine.deleteMany.mockResolvedValue({
        count: ticked,
      });
    };

    it("removes the ticked lines when the count matches", async () => {
      withList(3);
      const res = await post({ expectedCount: 3 }).expect(200);
      expect(res.body).toEqual({ removed: 3 });
      expect(prisma.shoppingLine.deleteMany).toHaveBeenCalledTimes(1);
    });

    it("answers 409 and removes nothing when the count differs", async () => {
      withList(4);
      const res = await post({ expectedCount: 3 }).expect(409);
      expect(res.type).toBe("application/problem+json");
      expect(res.body.type).toContain("/problems/ticked-lines-changed");
      expect(prisma.shoppingLine.deleteMany).not.toHaveBeenCalled();
    });

    it("answers 409 for a missing list unless 0 was expected", async () => {
      await post({ expectedCount: 2 }).expect(409);
      expect((await post({ expectedCount: 0 }).expect(200)).body).toEqual({
        removed: 0,
      });
    });

    it.each([
      ["no body", undefined],
      ["a missing expectedCount", {}],
      ["null", { expectedCount: null }],
      ["a negative count", { expectedCount: -1 }],
      ["a float", { expectedCount: 1.5 }],
      ["a string", { expectedCount: "2" }],
      ["too many", { expectedCount: 1001 }],
    ])("rejects %s", async (_label, body) => {
      await post(body).expect(400);
    });

    it("requires the forwarded identity", async () => {
      await http()
        .post("/shopping/ticked/remove")
        .send({ expectedCount: 0 })
        .expect(401);
    });
  });

  it("DELETE /shopping/lines/:id still answers 204, or 404 for a line that isn't the caller's", async () => {
    prisma.shoppingLine.findFirst.mockResolvedValue(null);
    await http().delete(`/shopping/lines/${ONION}`).set(IDENTITY).expect(404);
  });

  it("404s a malformed line id", async () => {
    await http()
      .patch("/shopping/lines/nope")
      .set(IDENTITY)
      .send({ ticked: true })
      .expect(404);
  });
});
