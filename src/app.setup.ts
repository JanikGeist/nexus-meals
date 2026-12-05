import { ValidationPipe } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import {
  applyRuntimeDefaults,
  ProblemDetailsFilter,
  problemValidationExceptionFactory,
} from "@nexusofconstructs/http";
import { setupOpenApi } from "@nexusofconstructs/http/swagger";

/** Request bodies above this are rejected with 413. Recipes with long descriptions and many lines outgrow Express' 100 kB default. */
export const JSON_BODY_LIMIT = "1mb";

/**
 * Everything main.ts sets up on the app besides listening, so the e2e tests
 * run against the same pipeline as production.
 */
export function configureApp(app: NestExpressApplication): void {
  applyRuntimeDefaults(app);
  // Registered before init, so Nest skips its own default JSON parser.
  app.useBodyParser("json", { limit: JSON_BODY_LIMIT });

  app.useGlobalFilters(new ProblemDetailsFilter());
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      exceptionFactory: problemValidationExceptionFactory,
    }),
  );

  const swaggerConfig = new DocumentBuilder()
    .setTitle("nexus-meals API")
    .setDescription(
      "Meals — recipes, ingredient catalog, weekly meal plan and shopping list",
    )
    .setVersion("1.0")
    .addServer("/api/meals")
    .build();
  setupOpenApi(app, SwaggerModule.createDocument(app, swaggerConfig));
}
