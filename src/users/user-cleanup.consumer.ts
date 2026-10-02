import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import {
  EVENTS_EXCHANGE,
  MessageConsumers,
  PoisonMessageError,
} from "@janikgeist/nexus-messaging";
import { PrismaService } from "../prisma/prisma.service";

/** Published by nexus-user after an admin deleted a user. */
export const USER_DELETED = "user.user.deleted";

export interface UserDeleted {
  /** The deleted user's Keycloak sub. */
  userId: string;
}

/** Counts of what removeUser deleted, per kind. Grows with each owned model. */
export type RemovedCounts = Record<string, number>;

/** Deletes everything a deleted user owned here. */
@Injectable()
export class UserCleanupConsumer implements OnModuleInit {
  private readonly logger = new Logger(UserCleanupConsumer.name);

  constructor(
    private readonly consumers: MessageConsumers,
    private readonly prisma: PrismaService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.consumers.register<UserDeleted>({
      purpose: "user-cleanup",
      bindings: [{ exchange: EVENTS_EXCHANGE, routingKey: USER_DELETED }],
      validate: toUserDeleted,
      handle: async ({ data }) => {
        const removed = await this.removeUser(data.userId);
        const summary = Object.entries(removed)
          .map(([kind, count]) => `${count} ${kind}`)
          .join(", ");
        this.logger.log(
          `user ${data.userId} deleted: removed ${summary || "nothing"}`,
        );
      },
    });
  }

  /**
   * Idempotent: a second run finds nothing. Children before parents: each
   * feature adds its deleteMany above the ones it references (plan weeks
   * before recipes, recipes before private ingredients). Ingredient names cascade with their ingredient.
   */
  removeUser(userId: string): Promise<RemovedCounts> {
    return this.prisma.$transaction(async (tx) => {
      // Week slots and entries cascade with their week. Weeks go first:
      // entries reference recipes (Restrict).
      const weeks = await tx.planWeek.deleteMany({
        where: { ownerUserId: userId },
      });
      // Lines and their sources cascade with the list.
      const lists = await tx.shoppingList.deleteMany({
        where: { ownerUserId: userId },
      });
      const slots = await tx.mealSlotTemplate.deleteMany({
        where: { ownerUserId: userId },
      });
      // Lines and steps cascade with their recipe.
      const recipes = await tx.recipe.deleteMany({
        where: { ownerUserId: userId },
      });
      const ingredients = await tx.ingredient.deleteMany({
        where: { ownerUserId: userId },
      });
      return {
        "plan week(s)": weeks.count,
        "shopping list(s)": lists.count,
        "meal slot(s)": slots.count,
        "recipe(s)": recipes.count,
        "private ingredient(s)": ingredients.count,
      };
    });
  }
}

export function toUserDeleted(data: unknown): UserDeleted {
  const userId = (data as { userId?: unknown } | null)?.userId;
  if (typeof userId !== "string" || userId === "") {
    throw new PoisonMessageError("user.user.deleted without a userId");
  }
  return { userId };
}
