import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import type {
  ConsumerDefinition,
  MessageConsumers,
  ReceivedMessage,
} from "@nexusofconstructs/messaging";
import { PoisonMessageError } from "@nexusofconstructs/messaging";
import type { Prisma } from "@prisma/client";
import {
  UserCleanupConsumer,
  toUserDeleted,
  type UserDeleted,
} from "../../src/users/user-cleanup.consumer";

describe("UserCleanupConsumer", () => {
  let tx: DeepMockProxy<Prisma.TransactionClient>;
  let consumer: UserCleanupConsumer;
  let definition: ConsumerDefinition<UserDeleted, Prisma.TransactionClient>;

  beforeEach(async () => {
    tx = mockDeep<Prisma.TransactionClient>();
    const consumers = {
      register: jest.fn(
        async (
          d: ConsumerDefinition<UserDeleted, Prisma.TransactionClient>,
        ) => {
          definition = d;
        },
      ),
    } as unknown as MessageConsumers;
    consumer = new UserCleanupConsumer(consumers);
    await consumer.onModuleInit();
  });

  it("consumes user.user.deleted on meals.user-cleanup", () => {
    expect(definition.purpose).toBe("user-cleanup");
    expect(definition.bindings).toEqual([
      { exchange: "nexus.events", routingKey: "user.user.deleted" },
    ]);
  });

  it("deletes plan weeks, shopping list, meal slots, recipes, then private ingredients", async () => {
    const order: string[] = [];
    tx.shoppingList.deleteMany.mockImplementation((() => {
      order.push("shopping");
      return Promise.resolve({ count: 1 });
    }) as never);
    tx.planWeek.deleteMany.mockImplementation((() => {
      order.push("weeks");
      return Promise.resolve({ count: 5 });
    }) as never);
    tx.mealSlotTemplate.deleteMany.mockImplementation((() => {
      order.push("slots");
      return Promise.resolve({ count: 4 });
    }) as never);
    tx.recipe.deleteMany.mockImplementation((() => {
      order.push("recipes");
      return Promise.resolve({ count: 3 });
    }) as never);
    tx.ingredient.deleteMany.mockImplementation((() => {
      order.push("ingredients");
      return Promise.resolve({ count: 2 });
    }) as never);
    await definition.handle({
      data: { userId: "sub-1" },
      tx: tx as Prisma.TransactionClient,
    } as ReceivedMessage<UserDeleted, Prisma.TransactionClient>);

    expect(order).toEqual([
      "weeks",
      "shopping",
      "slots",
      "recipes",
      "ingredients",
    ]);
    const where = { where: { ownerUserId: "sub-1" } };
    expect(tx.planWeek.deleteMany).toHaveBeenCalledWith(where);
    expect(tx.shoppingList.deleteMany).toHaveBeenCalledWith(where);
    expect(tx.mealSlotTemplate.deleteMany).toHaveBeenCalledWith(where);
    expect(tx.recipe.deleteMany).toHaveBeenCalledWith(where);
    expect(tx.ingredient.deleteMany).toHaveBeenCalledWith(where);
    await expect(consumer.removeUser(tx, "sub-1")).resolves.toEqual({
      "plan week(s)": 5,
      "shopping list(s)": 1,
      "meal slot(s)": 4,
      "recipe(s)": 3,
      "private ingredient(s)": 2,
    });
  });

  it("validates the payload through toUserDeleted", () => {
    expect(definition.validate).toBe(toUserDeleted);
    expect(toUserDeleted({ userId: "sub-1" })).toEqual({ userId: "sub-1" });
  });

  it("parks an event without a userId", () => {
    expect(() => toUserDeleted({})).toThrow(PoisonMessageError);
    expect(() => toUserDeleted(null)).toThrow(PoisonMessageError);
    expect(() => toUserDeleted({ userId: "" })).toThrow(PoisonMessageError);
    expect(() => toUserDeleted({ userId: 42 })).toThrow(PoisonMessageError);
  });
});
