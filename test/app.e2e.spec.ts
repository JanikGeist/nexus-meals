import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import { mockDeep } from "jest-mock-extended";
import request = require("supertest");
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.setup";
import { PrismaService } from "../src/prisma/prisma.service";

describe("HTTP app (e2e)", () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(mockDeep<PrismaService>())
      .compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it("serves /health at the stripped root without identity headers", async () => {
    const res = await request(app.getHttpServer()).get("/health").expect(200);
    expect(res.body).toEqual({ status: "ok" });
  });

  it("serves the OpenAPI document with the /api/meals server", async () => {
    const res = await request(app.getHttpServer())
      .get("/openapi.json")
      .expect(200);
    expect(res.body.servers).toEqual([{ url: "/api/meals" }]);
  });

  it("accepts JSON bodies above Express' 100 kB default", async () => {
    const body = JSON.stringify({ text: "x".repeat(200 * 1024) });
    // No route takes a POST yet, so a parsed body ends in 404 rather than 413.
    await request(app.getHttpServer())
      .post("/health")
      .set("Content-Type", "application/json")
      .send(body)
      .expect(404);
  });

  it("rejects JSON bodies above 1 MB", async () => {
    const body = JSON.stringify({ text: "x".repeat(1100 * 1024) });
    await request(app.getHttpServer())
      .post("/health")
      .set("Content-Type", "application/json")
      .send(body)
      .expect(413);
  });
});
