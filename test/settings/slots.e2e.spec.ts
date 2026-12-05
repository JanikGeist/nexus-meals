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
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("Settings slots HTTP (e2e)", () => {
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
    prisma.$transaction.mockImplementation(((fn: (tx: unknown) => unknown) =>
      fn(prisma)) as never);
    prisma.$queryRaw.mockResolvedValue([] as never);
    prisma.mealSlotTemplate.create.mockResolvedValue({
      id: A,
      name: "Lunch",
      kcalTarget: 800,
      position: 0,
    } as never);
  });

  const http = () => request(app.getHttpServer());

  it("requires the forwarded identity", async () => {
    await http().get("/settings/slots").expect(401);
  });

  it("creates a slot", async () => {
    const res = await http()
      .post("/settings/slots")
      .set(IDENTITY)
      .send({ name: "Lunch", kcalTarget: 800 })
      .expect(201);
    expect(res.body).toEqual({
      id: A,
      name: "Lunch",
      kcalTarget: 800,
      position: 0,
    });
  });

  it.each([
    ["an empty name", { name: "   ", kcalTarget: 100 }],
    ["a 41-character name", { name: "x".repeat(41), kcalTarget: 100 }],
    ["a negative target", { name: "A", kcalTarget: -1 }],
    ["a target above 5,000", { name: "A", kcalTarget: 5001 }],
    ["a fractional target", { name: "A", kcalTarget: 10.5 }],
    ["no target", { name: "A" }],
  ])("rejects %s", async (_label, body) => {
    await http().post("/settings/slots").set(IDENTITY).send(body).expect(400);
  });

  it("accepts the limits", async () => {
    await http()
      .post("/settings/slots")
      .set(IDENTITY)
      .send({ name: "x".repeat(40), kcalTarget: 5000 })
      .expect(201);
    await http()
      .post("/settings/slots")
      .set(IDENTITY)
      .send({ name: "Fasting", kcalTarget: 0 })
      .expect(201);
  });

  it("answers the 9th slot with 400 SLOT_LIMIT", async () => {
    prisma.$queryRaw.mockResolvedValue(
      Array.from({ length: 8 }, (_, i) => ({ id: `id-${i}` })) as never,
    );
    const res = await http()
      .post("/settings/slots")
      .set(IDENTITY)
      .send({ name: "Ninth", kcalTarget: 100 })
      .expect(400);
    expect(res.body.type).toBe(
      "https://nexusofconstructs.de/problems/slot-limit",
    );
  });

  it("validates the reorder body", async () => {
    await http()
      .put("/settings/slots/order")
      .set(IDENTITY)
      .send({ ids: ["not-a-uuid"] })
      .expect(400);
    await http()
      .put("/settings/slots/order")
      .set(IDENTITY)
      .send({ ids: [A, A] })
      .expect(400);
  });

  it("404s a non-UUID slot id without a lookup", async () => {
    await http()
      .patch("/settings/slots/nope")
      .set(IDENTITY)
      .send({ kcalTarget: 1 })
      .expect(404);
    expect(prisma.mealSlotTemplate.findFirst).not.toHaveBeenCalled();
  });
});
