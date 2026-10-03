import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import type {
  ConsumerDefinition,
  MessageConsumers,
  ReceivedMessage,
} from "@janikgeist/nexus-messaging";
import { PoisonMessageError } from "@janikgeist/nexus-messaging";
import type { PrismaService } from "../../src/prisma/prisma.service";
import {
  UserCleanupConsumer,
  toUserDeleted,
  type UserDeleted,
} from "../../src/users/user-cleanup.consumer";

describe("UserCleanupConsumer", () => {
  let prisma: DeepMockProxy<PrismaService>;
  let consumer: UserCleanupConsumer;
  let definition: ConsumerDefinition<UserDeleted>;

  beforeEach(async () => {
    prisma = mockDeep<PrismaService>();
    prisma.$transaction.mockImplementation(((fn: (tx: unknown) => unknown) =>
      fn(prisma)) as never);
    const consumers = {
      register: jest.fn(async (d: ConsumerDefinition<UserDeleted>) => {
        definition = d;
      }),
    } as unknown as MessageConsumers;
    consumer = new UserCleanupConsumer(
      consumers,
      prisma as unknown as PrismaService,
    );
    await consumer.onModuleInit();
  });

  it("consumes user.user.deleted on meals.user-cleanup", () => {
    expect(definition.purpose).toBe("user-cleanup");
    expect(definition.bindings).toEqual([
      { exchange: "nexus.events", routingKey: "user.user.deleted" },
    ]);
  });

  it("deletes the user's private ingredients", async () => {
    prisma.ingredient.deleteMany.mockResolvedValue({ count: 2 });
    await definition.handle({
      data: { userId: "sub-1" },
    } as ReceivedMessage<UserDeleted>);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.ingredient.deleteMany).toHaveBeenCalledWith({
      where: { ownerUserId: "sub-1" },
    });
    await expect(consumer.removeUser("sub-1")).resolves.toEqual({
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
