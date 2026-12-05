import { randomUUID } from "node:crypto";
import request = require("supertest");
import { createEnvelope, EVENTS_EXCHANGE } from "@nexusofconstructs/messaging";
import { FILE_DELETED } from "../../src/files/file-cleanup.consumer";
import { USER_DELETED } from "../../src/users/user-cleanup.consumer";
import {
  ADMIN,
  ALICE,
  BOB,
  eventually,
  startApp,
  type IntegrationApp,
} from "./harness";

describe("messaging (real RabbitMQ)", () => {
  let it_: IntegrationApp;
  let onion: string;

  const http = () => request(it_.app.getHttpServer());

  /** A recipe with a cover image, a slot, a planned week and a shopping line. */
  async function fill(
    userId: string,
  ): Promise<{ recipe: string; image: string }> {
    const image = randomUUID();
    it_.files.set(image, { ownerUserId: userId, contentType: "image/png" });
    const recipe = await http()
      .post("/recipes")
      .set(it_.as(userId))
      .send({
        title: "stew",
        basePortions: 2,
        kcalPerPortion: 400,
        imageFileId: image,
        ingredients: [{ ingredientId: onion, amount: "1", unit: "PIECE" }],
      })
      .expect(201);
    await http()
      .post("/ingredients")
      .set(it_.as(userId))
      .send({ name: `own spice ${randomUUID().slice(0, 8)}` })
      .expect(201);
    await http()
      .post("/settings/slots")
      .set(it_.as(userId))
      .send({ name: `Dinner ${randomUUID().slice(0, 8)}`, kcalTarget: 700 })
      .expect(201);
    const week = await http()
      .put("/plan/weeks/2026/43")
      .set(it_.as(userId))
      .expect(200);
    await http()
      .post("/plan/entries")
      .set(it_.as(userId))
      .send({
        weekSlotId: week.body.slots[0].id,
        day: 1,
        recipeId: recipe.body.id,
        portions: 2,
      })
      .expect(201);
    await http()
      .post("/shopping/items")
      .set(it_.as(userId))
      .send({ text: "bread" })
      .expect(201);
    return { recipe: recipe.body.id, image };
  }

  /** Row counts of everything a user owns. */
  const owned = (ownerUserId: string) =>
    Promise.all([
      it_.prisma.recipe.count({ where: { ownerUserId } }),
      it_.prisma.ingredient.count({ where: { ownerUserId } }),
      it_.prisma.mealSlotTemplate.count({ where: { ownerUserId } }),
      it_.prisma.planWeek.count({ where: { ownerUserId } }),
      it_.prisma.shoppingList.count({ where: { ownerUserId } }),
    ]);

  beforeAll(async () => {
    it_ = await startApp();
    const res = await http()
      .post("/admin/ingredients")
      .set(it_.as(ADMIN))
      .send({ nameDe: "Zwiebel", nameEn: "Onion" })
      .expect(201);
    onion = res.body.id;
    // The consumers declare their queues once the broker connection is up.
    await eventually(() => it_.broker.messageCount("meals.user-cleanup"));
    await eventually(() => it_.broker.messageCount("meals.file-cleanup"));
  });

  afterAll(async () => {
    await it_.close();
  }, 30_000);

  it("removes everything of a user nexus-user deleted, and nobody else's", async () => {
    await fill(ALICE);
    await fill(BOB);
    const bobBefore = await owned(BOB);
    expect(bobBefore).toEqual([1, 1, 1, 1, 1]);

    await it_.broker.publishAs(
      "user",
      EVENTS_EXCHANGE,
      USER_DELETED,
      createEnvelope(USER_DELETED, { userId: ALICE }, "nexus-user"),
    );

    await eventually(async () => {
      expect(await owned(ALICE)).toEqual([0, 0, 0, 0, 0]);
    });
    expect(await owned(BOB)).toEqual(bobBefore);
    // The global catalog is nobody's: it stays.
    await expect(
      it_.prisma.ingredient.findUnique({ where: { id: onion } }),
    ).resolves.not.toBeNull();
  });

  it("clears the cover image of the recipes whose file nexus-files deleted", async () => {
    const mine = await fill(BOB);
    const other = await fill(BOB);

    await it_.broker.publishAs(
      "files",
      EVENTS_EXCHANGE,
      FILE_DELETED,
      createEnvelope(FILE_DELETED, { fileId: mine.image }, "nexus-files"),
    );

    await eventually(async () => {
      const recipe = await it_.prisma.recipe.findUnique({
        where: { id: mine.recipe },
      });
      expect(recipe?.imageFileId).toBeNull();
    });
    const untouched = await it_.prisma.recipe.findUnique({
      where: { id: other.recipe },
    });
    expect(untouched?.imageFileId).toBe(other.image);
  });

  it.each([
    [USER_DELETED, "user", "meals.user-cleanup.dlq"],
    [FILE_DELETED, "files", "meals.file-cleanup.dlq"],
  ])(
    "parks a malformed %s in its dead-letter queue",
    async (routingKey, publisher, dlq) => {
      const bobBefore = await owned(BOB);
      await it_.broker.publishAs(
        publisher,
        EVENTS_EXCHANGE,
        routingKey,
        createEnvelope(routingKey, {}, `nexus-${publisher}`),
      );
      await eventually(async () => {
        expect(await it_.broker.messageCount(dlq)).toBe(1);
      });
      expect(await owned(BOB)).toEqual(bobBefore);
    },
  );
});
