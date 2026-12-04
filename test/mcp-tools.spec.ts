import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { mockDeep } from "jest-mock-extended";
import {
  checkMcpToolGuards,
  checkMcpToolsInDocument,
  type OpenApiDocumentLike,
} from "@janikgeist/nexus-authz/mcp";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";
import { AdminIngredientsController } from "../src/ingredients/admin-ingredients.controller";
import { IngredientsController } from "../src/ingredients/ingredients.controller";
import { PlanController } from "../src/plan/plan.controller";
import { RecipesController } from "../src/recipes/recipes.controller";
import { SlotsController } from "../src/settings/slots.controller";
import { ShoppingController } from "../src/shopping/shopping.controller";
import { UnitsController } from "../src/units/units.controller";

// nexus-mcp turns every @McpTool route into a tool for AI clients. This fails
// CI on admin/internal routes, unconstrained path params, write tools with the
// read scope and tools behind AdminGuard/ServiceTokenGuard.
describe("MCP tools", () => {
  let app: INestApplication;
  let document: OpenApiDocumentLike;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(mockDeep<PrismaService>())
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().build(),
    ) as unknown as OpenApiDocumentLike;
  });

  // Closing waits for the messaging module's pending broker connect (the
  // broker is unreachable in tests), which can outlast Jest's 5 s default.
  afterAll(async () => {
    await app.close();
  }, 30_000);

  const extension = (path: string, method: string) =>
    (document.paths[path] as Record<string, { "x-mcp"?: unknown }>)[method]?.[
      "x-mcp"
    ] as { name: string; scope?: string } | undefined;

  it("exposes reads, the shopping list, planning and recipe saving, nothing else", () => {
    const tools = Object.entries(document.paths).flatMap(([path, item]) =>
      Object.entries(item)
        .filter(([, op]) => op && typeof op === "object" && "x-mcp" in op)
        .map(
          ([method, op]) =>
            `${method.toUpperCase()} ${path} ${(op as { "x-mcp": { name: string } })["x-mcp"].name}`,
        ),
    );
    expect(tools.sort()).toEqual([
      "DELETE /recipes/{id} recipe_delete",
      "GET /ingredients ingredients",
      "GET /plan/week week",
      "GET /recipes recipes",
      "GET /recipes/{id} recipe",
      "GET /recipes/{id}/plan-usage recipe_plan_usage",
      "GET /shopping shopping_list",
      "GET /units units",
      "PATCH /recipes/{id}/content recipe_replace_content",
      "PATCH /recipes/{id}/details recipe_update",
      "PATCH /shopping/lines/{id} shopping_update",
      "POST /ingredients ingredient_create",
      "POST /plan/entries plan_add",
      "POST /plan/week/open plan_open_week",
      "POST /recipes/text-only recipe_create",
      "POST /shopping/items shopping_add",
    ]);
  });

  it("asks the user before deleting a recipe, showing how many plan entries become one-offs", () => {
    expect(extension("/recipes/{id}", "delete")).toMatchObject({
      sensitive: true,
      destructiveHint: true,
      preview: {
        path: "/api/meals/recipes/{id}",
        title: "title",
        details: ["kcalPerPortion", "timeMinutes"],
        consequence: {
          path: "/api/meals/recipes/{id}/plan-usage",
          count: "entries",
        },
      },
    });
  });

  it("asks the user before a recipe's content is replaced", () => {
    expect(extension("/recipes/{id}/content", "patch")).toMatchObject({
      sensitive: true,
      destructiveHint: true,
      idempotentHint: true,
      preview: {
        path: "/api/meals/recipes/{id}",
        title: "title",
        details: ["kcalPerPortion", "basePortions"],
      },
    });
    expect(extension("/recipes/{id}/details", "patch")).not.toHaveProperty(
      "sensitive",
      true,
    );
  });

  it("puts every write tool behind meals:write", () => {
    for (const [path, method] of [
      ["/shopping/items", "post"],
      ["/shopping/lines/{id}", "patch"],
      ["/plan/entries", "post"],
      ["/plan/week/open", "post"],
      ["/recipes/text-only", "post"],
      ["/recipes/{id}/details", "patch"],
      ["/recipes/{id}/content", "patch"],
      ["/ingredients", "post"],
      ["/recipes/{id}", "delete"],
    ] as const) {
      expect(extension(path, method)?.scope).toBe("meals:write");
    }
    expect(extension("/shopping/lines/{id}", "patch")).toMatchObject({
      destructiveHint: true,
      idempotentHint: true,
    });
    expect(extension("/recipes/{id}/details", "patch")).toMatchObject({
      destructiveHint: true,
      idempotentHint: true,
    });
    expect(extension("/plan/week/open", "post")).toMatchObject({
      destructiveHint: false,
      idempotentHint: true,
    });
  });

  // Recipe delete is a tool only as a sensitive one (approval first, TKT-83).
  it("never exposes the full replace, duplicate, ingredient edits or admin routes", () => {
    expect(extension("/recipes", "post")).toBeUndefined();
    expect(extension("/plan/weeks/{isoYear}/{isoWeek}", "get")).toBeUndefined();
    expect(extension("/plan/weeks/{isoYear}/{isoWeek}", "put")).toBeUndefined();
    expect(extension("/recipes/{id}", "put")).toBeUndefined();
    expect(extension("/recipes/{id}", "patch")).toBeUndefined();
    expect(extension("/recipes/{id}/duplicate", "post")).toBeUndefined();
    expect(extension("/ingredients/{id}", "patch")).toBeUndefined();
    expect(extension("/ingredients/{id}", "delete")).toBeUndefined();
    expect(extension("/shopping/lines/{id}", "delete")).toBeUndefined();
    expect(extension("/shopping/lines", "delete")).toBeUndefined();
    const adminOrSettings = Object.keys(document.paths).filter(
      (p) => p.startsWith("/admin") || p.startsWith("/settings"),
    );
    expect(adminOrSettings.length).toBeGreaterThan(0);
    expect(
      adminOrSettings.flatMap((p) =>
        Object.keys(document.paths[p]!).filter((m) => extension(p, m)),
      ),
    ).toEqual([]);
  });

  const descriptions = () =>
    Object.values(document.paths).flatMap((item) =>
      Object.values(item).flatMap((op) => {
        const x = (op as { "x-mcp"?: { name: string; description: string } })[
          "x-mcp"
        ];
        return x ? [x] : [];
      }),
    );

  it("names other tools as <source>_<name> and only tools that exist", () => {
    const own = new Set(descriptions().map((t) => `meals_${t.name}`));
    // Tools of the other services this one's descriptions may point to.
    const foreign = /^(todos_create|nexus_whoami|vacations_[a-z_]+)$/;
    const reference = /\b(?:meals|todos|nexus|vacations)[._][a-z_]+\b/g;
    for (const { description } of descriptions()) {
      for (const ref of description.match(reference) ?? []) {
        expect(own.has(ref) || foreign.test(ref)).toBe(true);
      }
    }
    expect(descriptions().length).toBeGreaterThan(10);
  });

  it("explains the week tools' either/or and where today's date comes from", () => {
    const week = descriptions().find((t) => t.name === "week")!;
    const open = descriptions().find((t) => t.name === "plan_open_week")!;
    for (const tool of [week, open]) {
      expect(tool.description).toContain("nexus_whoami");
      expect(tool.description).toContain("isoYear");
      expect(tool.description).toContain("never both");
    }
  });

  it("types the week selector for the tool schema: a date, and integers within the supported weeks", () => {
    const operation = (path: string, method: string) =>
      (
        document.paths[path] as unknown as Record<
          string,
          {
            parameters?: Array<{
              name: string;
              schema?: Record<string, unknown>;
            }>;
            requestBody?: unknown;
          }
        >
      )[method]!;
    const query = Object.fromEntries(
      (operation("/plan/week", "get").parameters ?? []).map((p) => [
        p.name,
        p.schema,
      ]),
    );
    expect(query["date"]).toMatchObject({ type: "string", format: "date" });
    expect(query["isoYear"]).toMatchObject({
      type: "integer",
      minimum: 2000,
      maximum: 2100,
    });
    expect(query["isoWeek"]).toMatchObject({
      type: "integer",
      minimum: 1,
      maximum: 53,
    });
    const body = (
      document as unknown as {
        components: { schemas: Record<string, { properties?: object }> };
      }
    ).components.schemas["WeekBodyDto"]!.properties as Record<
      string,
      Record<string, unknown>
    >;
    expect(body["date"]).toMatchObject({ type: "string", format: "date" });
    expect(body["isoYear"]).toMatchObject({ type: "integer", minimum: 2000 });
    expect(body["isoWeek"]).toMatchObject({ type: "integer", maximum: 53 });
  });

  it("gives every id field of a tool's input format uuid", () => {
    const schemas = (
      document as unknown as {
        components: {
          schemas: Record<
            string,
            { properties?: Record<string, { format?: string }> }
          >;
        };
      }
    ).components.schemas;
    for (const [schema, fields] of [
      ["CreateEntryDto", ["weekSlotId", "recipeId"]],
      ["AddItemDto", ["ingredientId"]],
    ] as const) {
      for (const field of fields) {
        expect([schema, field, schemas[schema]?.properties?.[field]]).toEqual([
          schema,
          field,
          expect.objectContaining({ format: "uuid" }),
        ]);
      }
    }
    expect(schemas["CreateRecipeTextOnlyDto"]?.properties).not.toHaveProperty(
      "imageFileId",
    );
  });

  it("passes the nexus-authz MCP checks", () => {
    expect(checkMcpToolsInDocument(document)).toEqual([]);
    expect(
      checkMcpToolGuards([
        RecipesController,
        IngredientsController,
        AdminIngredientsController,
        UnitsController,
        ShoppingController,
        PlanController,
        SlotsController,
      ]),
    ).toEqual([]);
  });
});
