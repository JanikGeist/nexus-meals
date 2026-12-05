import { Module } from "@nestjs/common";
import { AuthzModule } from "@nexusofconstructs/authz";
import {
  MessagingModule,
  prismaIdempotencyStore,
} from "@nexusofconstructs/messaging";
import type { Prisma } from "@prisma/client";
import { PrismaModule } from "./prisma/prisma.module";
import { PrismaService } from "./prisma/prisma.service";
import { IngredientsModule } from "./ingredients/ingredients.module";
import { RecipesModule } from "./recipes/recipes.module";
import { SettingsModule } from "./settings/settings.module";
import { PlanModule } from "./plan/plan.module";
import { ShoppingModule } from "./shopping/shopping.module";
import { HealthController } from "./health/health.controller";
import { UserCleanupConsumer } from "./users/user-cleanup.consumer";

@Module({
  imports: [
    PrismaModule,
    AuthzModule.forRoot({ serviceName: "nexus-meals", callsServices: true }),
    // Meals only consumes; it publishes nothing, so it has no outbox to relay.
    MessagingModule.forRoot({
      serviceName: "meals",
      idempotency: {
        inject: [PrismaService],
        useFactory: (prisma: PrismaService) =>
          prismaIdempotencyStore<Prisma.TransactionClient>(prisma),
      },
    }),
    IngredientsModule,
    RecipesModule,
    SettingsModule,
    PlanModule,
    ShoppingModule,
  ],
  controllers: [HealthController],
  providers: [UserCleanupConsumer],
})
export class AppModule {}
