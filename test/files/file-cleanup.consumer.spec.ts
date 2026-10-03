import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import type {
  ConsumerDefinition,
  MessageConsumers,
  ReceivedMessage,
} from "@janikgeist/nexus-messaging";
import { PoisonMessageError } from "@janikgeist/nexus-messaging";
import type { PrismaService } from "../../src/prisma/prisma.service";
import {
  FileCleanupConsumer,
  toFileDeleted,
  type FileDeleted,
} from "../../src/files/file-cleanup.consumer";

describe("FileCleanupConsumer", () => {
  let prisma: DeepMockProxy<PrismaService>;
  let definition: ConsumerDefinition<FileDeleted>;

  beforeEach(async () => {
    prisma = mockDeep<PrismaService>();
    prisma.recipe.updateMany.mockResolvedValue({ count: 2 });
    const consumers = {
      register: jest.fn(async (d: ConsumerDefinition<FileDeleted>) => {
        definition = d;
      }),
    } as unknown as MessageConsumers;
    await new FileCleanupConsumer(
      consumers,
      prisma as unknown as PrismaService,
    ).onModuleInit();
  });

  it("consumes files.file.deleted on meals.file-cleanup", () => {
    expect(definition.purpose).toBe("file-cleanup");
    expect(definition.bindings).toEqual([
      { exchange: "nexus.events", routingKey: "files.file.deleted" },
    ]);
  });

  it("clears the cover of every recipe that used the file", async () => {
    await definition.handle({
      data: { fileId: "f1" },
    } as ReceivedMessage<FileDeleted>);
    expect(prisma.recipe.updateMany).toHaveBeenCalledWith({
      where: { imageFileId: "f1" },
      data: { imageFileId: null },
    });
  });

  it("parks an event without a fileId", () => {
    expect(() => toFileDeleted({})).toThrow(PoisonMessageError);
    expect(() => toFileDeleted(null)).toThrow(PoisonMessageError);
    expect(toFileDeleted({ fileId: "f1", ownerUserId: "u" })).toEqual({
      fileId: "f1",
    });
  });
});
