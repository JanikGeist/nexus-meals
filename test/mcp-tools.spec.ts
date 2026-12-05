import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { mockDeep } from "jest-mock-extended";
import {
  checkMcpToolGuards,
  checkMcpToolsInDocument,
  type OpenApiDocumentLike,
} from "@nexusofconstructs/authz/mcp";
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
      "DELETE /plan/days/{date}/entries plan_clear",
      "DELETE /plan/entries/{id} plan_remove",
      "DELETE /recipes/{id} recipe_delete",
      "DELETE /shopping/lines/{id} shopping_remove",
      "GET /ingredients ingredients",
      "GET /plan/days/{date} plan_day",
      "GET /plan/entries/{id} plan_entry",
      "GET /plan/week week",
      "GET /plan/week/suggestions plan_suggestions",
      "GET /recipes recipes",
      "GET /recipes/{id} recipe",
      "GET /recipes/{id}/plan-usage recipe_plan_usage",
      "GET /shopping shopping_list",
      "GET /shopping/lines/{id} shopping_line",
      "GET /shopping/plan-candidates shopping_plan_candidates",
      "GET /shopping/ticked shopping_ticked",
      "GET /units units",
      "PATCH /plan/entries/{id} plan_update",
      "PATCH /recipes/{id}/content recipe_replace_content",
      "PATCH /recipes/{id}/details recipe_update",
      "PATCH /shopping/lines/{id} shopping_update",
      "POST /ingredients ingredient_create",
      "POST /plan/entries plan_add",
      "POST /plan/week/open plan_open_week",
      "POST /recipes/text-only recipe_create",
      "POST /shopping/add-from-plan shopping_add_from_plan",
      "POST /shopping/items shopping_add",
      "POST /shopping/ticked/remove shopping_remove_ticked",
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

  it("asks the user before a plan entry is removed or a day is cleared, showing the real entries", () => {
    expect(extension("/plan/entries/{id}", "delete")).toMatchObject({
      sensitive: true,
      destructiveHint: true,
      preview: {
        path: "/api/meals/plan/entries/{id}",
        title: "title",
        details: ["weekday", "date", "slotName", "portions", "kcal"],
      },
    });
    expect(extension("/plan/days/{date}/entries", "delete")).toMatchObject({
      sensitive: true,
      destructiveHint: true,
      preview: {
        path: "/api/meals/plan/days/{date}",
        title: "title",
        details: ["summary", "kcal"],
        consequence: {
          path: "/api/meals/plan/days/{date}",
          count: "entryCount",
        },
      },
    });
    // Moving or changing an entry is undone by moving it back: no approval.
    expect(extension("/plan/entries/{id}", "patch")).not.toHaveProperty(
      "sensitive",
      true,
    );
  });

  it("asks the user before a shopping line or all ticked lines are removed, showing which", () => {
    expect(extension("/shopping/lines/{id}", "delete")).toMatchObject({
      sensitive: true,
      destructiveHint: true,
      scope: "meals:write",
      preview: {
        path: "/api/meals/shopping/lines/{id}",
        title: "name",
        details: ["quantity", "unit", "ticked"],
      },
    });
    expect(extension("/shopping/ticked/remove", "post")).toMatchObject({
      sensitive: true,
      destructiveHint: true,
      scope: "meals:write",
      preview: {
        path: "/api/meals/shopping/ticked",
        title: "title",
        details: ["summary"],
        consequence: { path: "/api/meals/shopping/ticked", count: "count" },
      },
    });
    // The web route (no count) and clearing the whole list stay web-only.
    expect(extension("/shopping/remove-ticked", "post")).toBeUndefined();
    expect(extension("/shopping/lines", "delete")).toBeUndefined();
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
      ["/plan/entries/{id}", "patch"],
      ["/plan/entries/{id}", "delete"],
      ["/plan/days/{date}/entries", "delete"],
      ["/shopping/add-from-plan", "post"],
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
    // The web's week-path routes are not tools (the AI-only date routes are).
    expect(
      extension("/plan/weeks/{isoYear}/{isoWeek}/entries", "delete"),
    ).toBeUndefined();
    expect(
      extension("/plan/weeks/{isoYear}/{isoWeek}/suggestions", "get"),
    ).toBeUndefined();
    expect(extension("/plan/week-slots/{id}", "patch")).toBeUndefined();
    expect(
      extension("/plan/weeks/{isoYear}/{isoWeek}/slots", "post"),
    ).toBeUndefined();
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

  it("explains the new plan tools: what fits, the week either/or, adding twice", () => {
    const by = (name: string) =>
      descriptions().find((t) => t.name === name)!.description;
    for (const name of ["plan_suggestions", "shopping_plan_candidates"]) {
      expect(by(name)).toContain("nexus_whoami");
      expect(by(name)).toContain("never both");
    }
    expect(by("plan_suggestions")).toContain("slotPosition");
    expect(by("plan_suggestions")).toContain("targetKcal");
    expect(by("shopping_add_from_plan")).toContain("meals_shopping_list");
    expect(by("shopping_add_from_plan")).toContain("twice");
    expect(by("plan_clear")).toContain("meals_plan_day");
    expect(by("plan_remove")).toContain("approval");
    expect(by("shopping_remove")).toContain("meals_shopping_list");
    expect(by("shopping_remove")).toContain("approval");
    expect(by("shopping_remove")).toContain("meals_shopping_remove_ticked");
    expect(by("shopping_remove_ticked")).toContain("meals_shopping_ticked");
    expect(by("shopping_ticked")).toContain("meals_shopping_remove_ticked");
    expect(by("shopping_line")).toContain("meals_shopping_list");
  });

  it("types the inputs of the new plan tools for the tool schema", () => {
    const schemas = (
      document as unknown as {
        components: {
          schemas: Record<
            string,
            { properties?: Record<string, Record<string, unknown>> }
          >;
        };
      }
    ).components.schemas;
    const update = schemas["UpdateEntryDto"]!.properties!;
    expect(update["portions"]).toMatchObject({
      type: "integer",
      minimum: 1,
      maximum: 20,
    });
    expect(update["day"]).toMatchObject({
      type: "integer",
      minimum: 1,
      maximum: 7,
    });
    expect(update["weekSlotId"]).toMatchObject({ format: "uuid" });
    for (const field of Object.values(update)) {
      expect(field["description"]).toEqual(expect.any(String));
    }
    const operation = (path: string) =>
      (
        document.paths[path] as unknown as Record<
          string,
          { parameters?: Array<{ name: string; schema?: object }> }
        >
      )["get"]!;
    const query = Object.fromEntries(
      (operation("/plan/week/suggestions").parameters ?? []).map((p) => [
        p.name,
        p.schema,
      ]),
    );
    expect(query["day"]).toMatchObject({ type: "integer", minimum: 1 });
    expect(query["slotPosition"]).toMatchObject({
      type: "integer",
      minimum: 0,
      maximum: 7,
    });
    expect(query["date"]).toMatchObject({ type: "string", format: "date" });
    expect(query["isoWeek"]).toMatchObject({ type: "integer", maximum: 53 });
    const candidates = Object.fromEntries(
      (operation("/shopping/plan-candidates").parameters ?? []).map((p) => [
        p.name,
        p.schema,
      ]),
    );
    expect(candidates["days"]).toMatchObject({ type: "string" });
    expect(candidates["date"]).toMatchObject({ format: "date" });
    const add = schemas["AddFromPlanDto"]!.properties!;
    expect(add["entryIds"]).toMatchObject({ type: "array", maxItems: 200 });
    expect(schemas["RecipePortionsDto"]!.properties!["recipeId"]).toMatchObject(
      { format: "uuid" },
    );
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

  // nexus-mcp derives each tool's outputSchema from the 200/201 JSON response
  // (TKT-180); a route without one has no result schema, so no structured result.
  type Schema = {
    $ref?: string;
    type?: string;
    items?: Schema;
    properties?: Record<string, unknown>;
  };
  /** The schema (a list's item schema) describes named fields, so it is not an empty object. */
  const hasProperties = (schema: Schema): boolean => {
    const components = (
      document as unknown as { components: { schemas: Record<string, Schema> } }
    ).components.schemas;
    const resolved = schema.$ref
      ? components[schema.$ref.replace("#/components/schemas/", "")]
      : schema;
    if (!resolved) return false;
    if (resolved.type === "array")
      return !!resolved.items && hasProperties(resolved.items);
    return Object.keys(resolved.properties ?? {}).length > 0;
  };

  it("declares a JSON response schema on every tool route that has a body", () => {
    const missing: string[] = [];
    for (const [path, item] of Object.entries(document.paths)) {
      for (const [method, op] of Object.entries(item)) {
        const operation = op as {
          "x-mcp"?: unknown;
          responses?: Record<
            string,
            { content?: Record<string, { schema?: object }> }
          >;
        };
        if (!operation?.["x-mcp"]) continue;
        const responses = operation.responses ?? {};
        if ("204" in responses) continue;
        const ok = responses["200"] ?? responses["201"];
        const schema = ok?.content?.["application/json"]?.schema;
        if (!schema || !hasProperties(schema))
          missing.push(`${method.toUpperCase()} ${path}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("declares the removed count as an integer on the AI route that removes ticked lines", () => {
    const op = document.paths["/shopping/ticked/remove"]?.post as unknown as {
      responses: Record<
        string,
        { content: Record<string, { schema: { $ref: string } }> }
      >;
    };
    const ref = op.responses["200"]!.content["application/json"]!.schema.$ref;
    const schemas = (
      document as unknown as {
        components: { schemas: Record<string, { properties?: object }> };
      }
    ).components.schemas;
    expect(
      schemas[ref.replace("#/components/schemas/", "")]?.properties,
    ).toEqual({ removed: expect.objectContaining({ type: "integer" }) });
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
