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
      "GET /plan/weeks/{isoYear}/{isoWeek} week",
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
      "POST /recipes recipe_create",
      "POST /shopping/items shopping_add",
      "PUT /plan/weeks/{isoYear}/{isoWeek} plan_open_week",
    ]);
  });

  it("asks the user before deleting a recipe, showing how many plan entries become one-offs", () => {
    expect(extension("/recipes/{id}", "delete")).toMatchObject({
      sensitive: true,
      destructiveHint: true,
      preview: {
        path: "/api/meals/recipes/{id}",
        title: "title",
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
      ["/plan/weeks/{isoYear}/{isoWeek}", "put"],
      ["/recipes", "post"],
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
    expect(extension("/plan/weeks/{isoYear}/{isoWeek}", "put")).toMatchObject({
      destructiveHint: false,
      idempotentHint: true,
    });
  });

  // Recipe delete is a tool only as a sensitive one (approval first, TKT-83).
  it("never exposes the full replace, duplicate, ingredient edits or admin routes", () => {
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
