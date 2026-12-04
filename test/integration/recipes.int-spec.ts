import request = require("supertest");
import { ExcerptBackfillService } from "../../src/recipes/excerpt-backfill.service";
import { ADMIN, ALICE, BOB, startApp, type IntegrationApp } from "./harness";

describe("recipes and ingredient search (real MySQL)", () => {
  let it_: IntegrationApp;
  const http = () => request(it_.app.getHttpServer());
  const ingredients: string[] = [];

  beforeAll(async () => {
    it_ = await startApp();
    for (const [nameDe, nameEn] of [
      ["Zwiebel", "Onion"],
      ["Frühlingszwiebel", "Spring onion"],
      ["Knoblauch", "Garlic"],
    ]) {
      const res = await http()
        .post("/admin/ingredients")
        .set(it_.as(ADMIN))
        .send({ nameDe, nameEn })
        .expect(201);
      ingredients.push(res.body.id as string);
    }
  });

  afterAll(async () => {
    await it_.close();
  }, 30_000);

  it("stores 100 lines and 50 steps in order and lists the stored excerpt", async () => {
    const res = await http()
      .post("/recipes")
      .set(it_.as(ALICE))
      .send({
        title: "Big soup",
        descriptionMd: "# Big\n**Very** big soup",
        basePortions: 4,
        kcalPerPortion: 300,
        ingredients: Array.from({ length: 100 }, (_, i) => ({
          ingredientId: ingredients[i % 3],
          amount: String(i + 1),
          unit: "G",
        })),
        steps: Array.from({ length: 50 }, (_, i) => `step ${i}`),
      })
      .expect(201);
    expect(res.body.ingredients).toHaveLength(100);
    expect(res.body.ingredients[99].amount).toBe("100");
    expect(res.body.steps[49]).toBe("step 49");

    const list = await http().get("/recipes").set(it_.as(ALICE)).expect(200);
    expect(list.body.items).toEqual([
      expect.objectContaining({ id: res.body.id, excerpt: "Very big soup" }),
    ]);
  });

  it("fills the excerpt of recipes saved before the column existed", async () => {
    const res = await http()
      .post("/recipes")
      .set(it_.as(ALICE))
      .send({
        title: "Old soup",
        descriptionMd: "*Old* soup",
        basePortions: 1,
        kcalPerPortion: 100,
        ingredients: [],
        steps: [],
      })
      .expect(201);
    await it_.prisma.recipe.update({
      where: { id: res.body.id },
      data: { excerpt: null },
    });

    await expect(it_.app.get(ExcerptBackfillService).run()).resolves.toBe(1);
    await expect(it_.app.get(ExcerptBackfillService).run()).resolves.toBe(0);
    const row = await it_.prisma.recipe.findUniqueOrThrow({
      where: { id: res.body.id },
    });
    expect(row.excerpt).toBe("Old soup");
  });

  it("finds prefixes and inner words of global and own names, never someone else's", async () => {
    await http()
      .post("/ingredients")
      .set(it_.as(BOB))
      .send({ name: "Zwiebelschmalz" })
      .expect(201);
    await http()
      .post("/ingredients")
      .set(it_.as(ALICE))
      .send({ name: "Röstzwiebel" })
      .expect(201);

    const hits = await http()
      .get("/ingredients?q=zwiebel")
      .set(it_.as(ALICE))
      .expect(200);
    const names = (hits.body as { name: string }[]).map((h) => h.name);
    expect(names).toEqual(["Onion", "Spring onion", "Röstzwiebel"]);
  });

  it("guards recipe edits with the version read, and any content change bumps it", async () => {
    const created = await http()
      .post("/recipes")
      .set(it_.as(BOB))
      .send({
        title: "Versioned",
        basePortions: 2,
        kcalPerPortion: 400,
        ingredients: [{ ingredientId: ingredients[0], amount: "1", unit: "G" }],
        steps: ["one"],
      })
      .expect(201);
    const id = created.body.id as string;
    const v1 = created.body.updatedAt as string;

    // Only the steps change: updatedAt still moves.
    await new Promise((r) => setTimeout(r, 5));
    const stepsOnly = await http()
      .patch(`/recipes/${id}/content`)
      .set(it_.as(BOB))
      .send({ steps: ["one", "two"], ifUpdatedAt: v1 })
      .expect(200);
    const v2 = stepsOnly.body.updatedAt as string;
    expect(new Date(v2).getTime()).toBeGreaterThan(new Date(v1).getTime());
    expect(stepsOnly.body.steps).toEqual(["one", "two"]);
    expect(stepsOnly.body.ingredients).toHaveLength(1);

    // Only the lines change.
    await new Promise((r) => setTimeout(r, 5));
    const linesOnly = await http()
      .patch(`/recipes/${id}/content`)
      .set(it_.as(BOB))
      .send({
        ingredients: [{ ingredientId: ingredients[1], amount: "2", unit: "G" }],
        ifUpdatedAt: v2,
      })
      .expect(200);
    const v3 = linesOnly.body.updatedAt as string;
    expect(new Date(v3).getTime()).toBeGreaterThan(new Date(v2).getTime());
    expect(linesOnly.body.steps).toEqual(["one", "two"]);

    // The stale version is refused on every route and nothing changes.
    for (const [path, body] of [
      ["", { title: "Stale" }],
      ["/details", { title: "Stale" }],
      ["/content", { steps: ["stale"] }],
    ] as const) {
      const res = await http()
        .patch(`/recipes/${id}${path}`)
        .set(it_.as(BOB))
        .send({ ...body, ifUpdatedAt: v1 })
        .expect(409);
      expect(res.body).toMatchObject({
        type: "https://nexusofconstructs.de/problems/recipe-changed",
        updatedAt: v3,
      });
    }
    const after = await http().get(`/recipes/${id}`).set(it_.as(BOB));
    expect(after.body).toMatchObject({
      title: "Versioned",
      steps: ["one", "two"],
      updatedAt: v3,
    });

    // Two writers with the same version: exactly one wins.
    const race = await Promise.all(
      ["A", "B"].map((t) =>
        http()
          .patch(`/recipes/${id}/details`)
          .set(it_.as(BOB))
          .send({ title: `Race ${t}`, ifUpdatedAt: v3 }),
      ),
    );
    expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
  });
});
