import { Module } from "@nestjs/common";
import { AuthzModule } from "@janikgeist/nexus-authz";
import {
  MessagingModule,
  prismaIdempotencyStore,
  prismaOutboxStore,
} from "@janikgeist/nexus-messaging";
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
    MessagingModule.forRoot({
      serviceName: "meals",
      outbox: {
        inject: [PrismaService],
        useFactory: (prisma: PrismaService) =>
          prismaOutboxStore<Prisma.TransactionClient>(
            (tx) => (tx ?? prisma).outboxMessage,
          ),
      },
      idempotency: {
        inject: [PrismaService],
        useFactory: (prisma: PrismaService) =>
          prismaIdempotencyStore(() => prisma.processedMessage),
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
