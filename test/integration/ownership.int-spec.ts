import { randomUUID } from "node:crypto";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import request = require("supertest");
import { openApiOperations } from "@nexusofconstructs/testing";
import { ADMIN, ALICE, BOB, startApp, type IntegrationApp } from "./harness";

/**
 * Bob calls every route of the API against Alice's data on a real database:
 * her recipe, private ingredient, slot template, plan week (slot and entry),
 * shopping line and recipe image, rebuilt before every case. A route on one of
 * her resources must refuse him; a route on his own collection (his week, his
 * list) must work on his data only. Either way her rows stay unchanged and no
 * response to him contains her ids or names. Every route of the API is listed
 * in FOREIGN or OWN: a new route without an entry fails "covers every route".
 */
interface Alice {
  ingredient: string;
  recipe: string;
  slot: string;
  weekSlot: string;
  entry: string;
  line: string;
  image: string;
  /** Unique per case; appears in every name she gives something. */
  tag: string;
}

type Method = "get" | "post" | "put" | "patch" | "delete";

interface Call {
  path: string;
  body?: object;
}

interface Case {
  /** As in the OpenAPI document, e.g. `PATCH /recipes/{id}`. */
  operation: string;
  call: (a: Alice) => Call;
  /**
   * 404 for her resource; 400 where her id is input to his own request; 403
   * on admin routes. Two values where either refusal is correct.
   */
  status: number | number[];
}

const YEAR = 2026;
const WEEK = 43;
const W = `/plan/weeks/${YEAR}/${WEEK}`;

/** The admin's global ingredient: shared catalog data, not Alice's. */
let globalIngredient: string;

const recipeBody = (title: string, extra: object = {}) => ({
  title,
  basePortions: 2,
  kcalPerPortion: 500,
  ingredients: [{ ingredientId: globalIngredient, amount: "200", unit: "G" }],
  steps: ["cook"],
  ...extra,
});

/** Routes on Alice's resources, or taking her ids as input. */
const FOREIGN: Case[] = [
  {
    operation: "PATCH /ingredients/{id}",
    call: (a) => ({
      path: `/ingredients/${a.ingredient}`,
      body: { name: "x" },
    }),
    status: 404,
  },
  {
    operation: "DELETE /ingredients/{id}",
    call: (a) => ({ path: `/ingredients/${a.ingredient}` }),
    status: 404,
  },
  {
    operation: "GET /ingredients/{id}/usage",
    call: (a) => ({ path: `/ingredients/${a.ingredient}/usage` }),
    status: 404,
  },
  {
    operation: "POST /ingredients/{id}/replace",
    call: (a) => ({
      path: `/ingredients/${a.ingredient}/replace`,
      body: { globalIngredientId: globalIngredient },
    }),
    status: 404,
  },
  {
    operation: "GET /recipes/{id}",
    call: (a) => ({ path: `/recipes/${a.recipe}` }),
    status: 404,
  },
  {
    operation: "PATCH /recipes/{id}",
    call: (a) => ({ path: `/recipes/${a.recipe}`, body: { title: "x" } }),
    status: 404,
  },
  {
    operation: "PATCH /recipes/{id}/details",
    call: (a) => ({
      path: `/recipes/${a.recipe}/details`,
      body: { title: "x" },
    }),
    status: 404,
  },
  {
    operation: "PATCH /recipes/{id}/content",
    call: (a) => ({
      path: `/recipes/${a.recipe}/content`,
      body: { steps: ["x"], ifUpdatedAt: new Date().toISOString() },
    }),
    status: 404,
  },
  {
    operation: "PUT /recipes/{id}",
    call: (a) => ({ path: `/recipes/${a.recipe}`, body: recipeBody("x") }),
    status: 404,
  },
  {
    operation: "DELETE /recipes/{id}",
    call: (a) => ({ path: `/recipes/${a.recipe}` }),
    status: 404,
  },
  {
    operation: "GET /recipes/{id}/image",
    call: (a) => ({ path: `/recipes/${a.recipe}/image` }),
    status: 404,
  },
  {
    operation: "GET /recipes/{id}/plan-usage",
    call: (a) => ({ path: `/recipes/${a.recipe}/plan-usage` }),
    status: 404,
  },
  {
    operation: "POST /recipes/{id}/duplicate",
    call: (a) => ({ path: `/recipes/${a.recipe}/duplicate` }),
    status: 404,
  },
  {
    operation: "PATCH /settings/slots/{id}",
    call: (a) => ({
      path: `/settings/slots/${a.slot}`,
      body: { kcalTarget: 1 },
    }),
    status: 404,
  },
  {
    operation: "DELETE /settings/slots/{id}",
    call: (a) => ({ path: `/settings/slots/${a.slot}` }),
    status: 404,
  },
  {
    operation: "PATCH /plan/week-slots/{id}",
    call: (a) => ({
      path: `/plan/week-slots/${a.weekSlot}`,
      body: { kcalTarget: 1 },
    }),
    status: 404,
  },
  {
    operation: "DELETE /plan/week-slots/{id}",
    call: (a) => ({ path: `/plan/week-slots/${a.weekSlot}?force=true` }),
    status: 404,
  },
  {
    operation: "PATCH /plan/entries/{id}",
    call: (a) => ({ path: `/plan/entries/${a.entry}`, body: { portions: 3 } }),
    status: 404,
  },
  {
    operation: "GET /plan/entries/{id}",
    call: (a) => ({ path: `/plan/entries/${a.entry}` }),
    status: 404,
  },
  {
    operation: "DELETE /plan/entries/{id}",
    call: (a) => ({ path: `/plan/entries/${a.entry}` }),
    status: 404,
  },
  {
    operation: "POST /plan/entries",
    call: (a) => ({
      path: "/plan/entries",
      body: { weekSlotId: a.weekSlot, day: 1, oneOffName: "x", oneOffKcal: 1 },
    }),
    status: 404,
  },
  {
    operation: "PATCH /shopping/lines/{id}",
    call: (a) => ({
      path: `/shopping/lines/${a.line}`,
      body: { ticked: false },
    }),
    status: 404,
  },
  {
    operation: "GET /shopping/lines/{id}",
    call: (a) => ({ path: `/shopping/lines/${a.line}` }),
    status: 404,
  },
  {
    operation: "DELETE /shopping/lines/{id}",
    call: (a) => ({ path: `/shopping/lines/${a.line}` }),
    status: 404,
  },
  {
    operation: "POST /shopping/add-from-plan",
    call: (a) => ({
      path: "/shopping/add-from-plan",
      body: {
        entryIds: [a.entry],
        portions: [{ recipeId: a.recipe, portions: 2 }],
      },
    }),
    status: [400, 404],
  },
  {
    operation: "POST /shopping/items",
    call: (a) => ({
      path: "/shopping/items",
      body: { ingredientId: a.ingredient, amount: "1", unit: "G" },
    }),
    status: [400, 404],
  },
  {
    operation: "POST /recipes",
    call: (a) => ({
      path: "/recipes",
      body: recipeBody("bob's", {
        ingredients: [{ ingredientId: a.ingredient, amount: "1", unit: "G" }],
      }),
    }),
    status: 400,
  },
  {
    operation: "POST /recipes/text-only",
    call: (a) => ({
      path: "/recipes/text-only",
      body: recipeBody("bob's", {
        ingredients: [{ ingredientId: a.ingredient, amount: "1", unit: "G" }],
      }),
    }),
    status: 400,
  },
  {
    operation: "PUT /settings/slots/order",
    call: (a) => ({ path: "/settings/slots/order", body: { ids: [a.slot] } }),
    status: [400, 404],
  },
  {
    operation: `PUT /plan/weeks/{isoYear}/{isoWeek}/slots/order`,
    call: (a) => ({ path: `${W}/slots/order`, body: { ids: [a.weekSlot] } }),
    status: [400, 404],
  },
  {
    operation: "GET /admin/ingredients",
    call: () => ({ path: "/admin/ingredients" }),
    status: 403,
  },
  {
    operation: "POST /admin/ingredients",
    call: () => ({
      path: "/admin/ingredients",
      body: { nameDe: "x", nameEn: "x" },
    }),
    status: 403,
  },
  {
    operation: "PATCH /admin/ingredients/{id}",
    call: () => ({
      path: `/admin/ingredients/${globalIngredient}`,
      body: { nameEn: "x" },
    }),
    status: 403,
  },
];

/**
 * Routes on Bob's own collections. He may use them (any status below 500),
 * but they must never reach or reveal Alice's data.
 */
const OWN: Array<{ operation: string; call: () => Call }> = [
  { operation: "GET /health", call: () => ({ path: "/health" }) },
  { operation: "GET /units", call: () => ({ path: "/units" }) },
  {
    operation: "GET /ingredients",
    call: () => ({ path: "/ingredients?q=alice" }),
  },
  {
    operation: "GET /ingredients/mine",
    call: () => ({ path: "/ingredients/mine" }),
  },
  {
    operation: "POST /ingredients",
    call: () => ({
      path: "/ingredients",
      body: { name: `bob ${randomUUID()}` },
    }),
  },
  { operation: "GET /recipes", call: () => ({ path: "/recipes?q=alice" }) },
  {
    operation: "GET /settings/slots",
    call: () => ({ path: "/settings/slots" }),
  },
  {
    operation: "POST /settings/slots",
    call: () => ({
      path: "/settings/slots",
      body: { name: `bob ${randomUUID().slice(0, 8)}`, kcalTarget: 500 },
    }),
  },
  {
    operation: "GET /plan/weeks/{isoYear}/{isoWeek}",
    call: () => ({ path: W }),
  },
  {
    operation: "PUT /plan/weeks/{isoYear}/{isoWeek}",
    call: () => ({ path: W }),
  },
  {
    // 2026-10-20 is a Tuesday of 2026-W43.
    operation: "GET /plan/week",
    call: () => ({ path: "/plan/week?date=2026-10-20" }),
  },
  {
    operation: "POST /plan/week/open",
    call: () => ({
      path: "/plan/week/open",
      body: { isoYear: YEAR, isoWeek: WEEK },
    }),
  },
  {
    operation: "GET /plan/week/suggestions",
    call: () => ({
      path: `/plan/week/suggestions?isoYear=${YEAR}&isoWeek=${WEEK}&day=1&slotPosition=0`,
    }),
  },
  {
    // 2026-10-19 is Monday (day 1) of 2026-W43, the day Alice has an entry on:
    // Bob sees and clears nothing of hers.
    operation: "GET /plan/days/{date}",
    call: () => ({ path: "/plan/days/2026-10-19" }),
  },
  {
    operation: "DELETE /plan/days/{date}/entries",
    call: () => ({ path: "/plan/days/2026-10-19/entries" }),
  },
  {
    operation: "GET /plan/weeks/{isoYear}/{isoWeek}/suggestions",
    call: () => ({ path: `${W}/suggestions?day=1&slotPosition=0` }),
  },
  {
    operation: "POST /plan/weeks/{isoYear}/{isoWeek}/slots",
    call: () => ({
      path: `${W}/slots`,
      body: { name: `bob ${randomUUID().slice(0, 8)}`, kcalTarget: 500 },
    }),
  },
  {
    operation: "DELETE /plan/weeks/{isoYear}/{isoWeek}/entries",
    call: () => ({ path: `${W}/entries` }),
  },
  { operation: "GET /shopping", call: () => ({ path: "/shopping" }) },
  {
    operation: "GET /shopping/plan-candidates",
    call: () => ({
      path: `/shopping/plan-candidates?isoYear=${YEAR}&isoWeek=${WEEK}&days=1`,
    }),
  },
  {
    operation: "GET /shopping/ticked",
    call: () => ({ path: "/shopping/ticked" }),
  },
  {
    operation: "DELETE /shopping/lines",
    call: () => ({ path: "/shopping/lines" }),
  },
  {
    operation: "POST /shopping/remove-ticked",
    call: () => ({ path: "/shopping/remove-ticked" }),
  },
  {
    // Bob has no ticked lines, so his count of 0 matches 0 and removes
    // nothing of Alice's; a count of hers would be a 409.
    operation: "POST /shopping/ticked/remove",
    call: () => ({
      path: "/shopping/ticked/remove",
      body: { expectedCount: 0 },
    }),
  },
];

/**
 * Rows in a stable order, nested includes too: MySQL returns rows without an
 * ORDER BY in no particular order, so a before/after comparison must not
 * depend on it.
 */
function stable(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value
      .map(stable)
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }
  if (value === null || typeof value !== "object" || value instanceof Date) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [key, stable(inner)]),
  );
}

describe("owner scoping (real MySQL)", () => {
  let it_: IntegrationApp;
  let alice: Alice;
  let run = 0;

  const send = (userId: string, method: Method, { path, body }: Call) => {
    const req = request(it_.app.getHttpServer())
      [method](path)
      .set(it_.as(userId));
    return body ? req.send(body) : req;
  };
  const methodOf = (operation: string) =>
    operation.split(" ")[0]!.toLowerCase() as Method;

  /** Everything Alice owns, as stored. */
  async function aliceRows(): Promise<unknown> {
    const p = it_.prisma;
    const owner = { ownerUserId: ALICE };
    const [ingredients, recipes, slots, weeks, lists] = await Promise.all([
      p.ingredient.findMany({ where: owner, include: { names: true } }),
      p.recipe.findMany({
        where: owner,
        include: { lines: true, steps: true },
      }),
      p.mealSlotTemplate.findMany({ where: owner }),
      p.planWeek.findMany({
        where: owner,
        include: { slots: { include: { entries: true } } },
      }),
      p.shoppingList.findMany({
        where: owner,
        include: { lines: { include: { sources: true } } },
      }),
    ]);
    return stable({ ingredients, recipes, slots, weeks, lists });
  }

  /**
   * Fails if a response to Bob mentions any of Alice's ids or names, except
   * those he sent himself (a 404's `instance` echoes the path he called).
   */
  function expectNoLeak(text: string, sent: Call = { path: "" }): void {
    const echoed = sent.path + JSON.stringify(sent.body ?? {});
    for (const value of Object.values(alice)) {
      if (!echoed.includes(value)) expect(text).not.toContain(value);
    }
  }

  beforeAll(async () => {
    it_ = await startApp();
    const global = await send(ADMIN, "post", {
      path: "/admin/ingredients",
      body: { nameDe: "Zwiebel", nameEn: "Onion" },
    }).expect(201);
    globalIngredient = global.body.id;
  });

  afterAll(async () => {
    await it_.close();
  }, 30_000);

  // Alice's data, rebuilt for every case: a call that wrongly succeeded must
  // not turn the next case into a 404 for a row that is already gone.
  beforeEach(async () => {
    const owner = { ownerUserId: ALICE };
    await it_.prisma.$transaction([
      it_.prisma.shoppingList.deleteMany({ where: owner }),
      it_.prisma.planWeek.deleteMany({ where: owner }),
      it_.prisma.recipe.deleteMany({ where: owner }),
      it_.prisma.ingredient.deleteMany({ where: owner }),
      it_.prisma.mealSlotTemplate.deleteMany({ where: owner }),
    ]);

    const tag = `alice${++run}x${randomUUID().slice(0, 8)}`;
    const image = randomUUID();
    it_.files.set(image, { ownerUserId: ALICE, contentType: "image/jpeg" });

    const ingredient = await send(ALICE, "post", {
      path: "/ingredients",
      body: { name: `${tag} spice` },
    }).expect(201);
    const recipe = await send(ALICE, "post", {
      path: "/recipes",
      body: recipeBody(`${tag} stew`, {
        imageFileId: image,
        ingredients: [
          { ingredientId: globalIngredient, amount: "200", unit: "G" },
          { ingredientId: ingredient.body.id, amount: "1", unit: "PINCH" },
        ],
      }),
    }).expect(201);
    const slot = await send(ALICE, "post", {
      path: "/settings/slots",
      body: { name: `${tag} lunch`.slice(0, 40), kcalTarget: 800 },
    }).expect(201);
    const week = await send(ALICE, "put", { path: W }).expect(200);
    const weekSlot = week.body.slots[0].id as string;
    const entry = await send(ALICE, "post", {
      path: "/plan/entries",
      body: {
        weekSlotId: weekSlot,
        day: 1,
        recipeId: recipe.body.id,
        portions: 2,
      },
    }).expect(201);
    await send(ALICE, "post", {
      path: "/shopping/items",
      body: { text: `${tag} bread` },
    }).expect(201);
    const list = await send(ALICE, "get", { path: "/shopping" }).expect(200);
    const line = list.body.lines[0].id as string;
    await send(ALICE, "patch", {
      path: `/shopping/lines/${line}`,
      body: { ticked: true },
    }).expect(200);

    alice = {
      ingredient: ingredient.body.id,
      recipe: recipe.body.id,
      slot: slot.body.id,
      weekSlot,
      entry: entry.body.id,
      line,
      image,
      tag,
    };
  });

  it("covers every route of the API", () => {
    const document = SwaggerModule.createDocument(
      it_.app,
      new DocumentBuilder().build(),
    );
    const listed = [...FOREIGN, ...OWN].map((c) => c.operation).sort();
    expect(openApiOperations(document)).toEqual(listed);
  });

  it.each(FOREIGN)(
    "$operation with Alice's data: refused for Bob, her rows unchanged",
    async ({ operation, call, status }) => {
      const before = await aliceRows();
      const sent = call(alice);
      const res = await send(BOB, methodOf(operation), sent);
      expect([status].flat()).toContain(res.status);
      expectNoLeak(res.text, sent);
      expect(await aliceRows()).toEqual(before);
    },
  );

  it.each(OWN)(
    "$operation on Bob's own data: never reaches or reveals Alice's",
    async ({ operation, call }) => {
      const before = await aliceRows();
      const res = await send(BOB, methodOf(operation), call());
      expect(res.status).toBeLessThan(500);
      expectNoLeak(res.text);
      expect(await aliceRows()).toEqual(before);
    },
  );

  it("refuses Alice's recipe and image in Bob's own plan and recipes", async () => {
    const before = await aliceRows();
    await send(BOB, "post", {
      path: "/settings/slots",
      body: { name: "bob lunch", kcalTarget: 800 },
    });
    const week = await send(BOB, "put", { path: W }).expect(200);
    const res = await send(BOB, "post", {
      path: "/plan/entries",
      body: {
        weekSlotId: week.body.slots[0].id,
        day: 2,
        recipeId: alice.recipe,
        portions: 1,
      },
    });
    expect([400, 404]).toContain(res.status);
    const image = await send(BOB, "post", {
      path: "/recipes",
      body: recipeBody("bob's", { imageFileId: alice.image }),
    });
    expect([400, 404]).toContain(image.status);
    expect(await aliceRows()).toEqual(before);
  });

  it("still serves Alice her own data (the matrix refused Bob, not everyone)", async () => {
    await send(ALICE, "get", { path: `/recipes/${alice.recipe}` }).expect(200);
    await send(ALICE, "get", { path: `/recipes/${alice.recipe}/image` }).expect(
      200,
    );
    const week = await send(ALICE, "get", { path: W }).expect(200);
    expect(JSON.stringify(week.body)).toContain(alice.entry);
  });
});
