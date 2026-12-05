import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import type {
  ConsumerDefinition,
  MessageConsumers,
  ReceivedMessage,
} from "@nexusofconstructs/messaging";
import { PoisonMessageError } from "@nexusofconstructs/messaging";
import type { Prisma } from "@prisma/client";
import {
  FileCleanupConsumer,
  toFileDeleted,
  type FileDeleted,
} from "../../src/files/file-cleanup.consumer";

describe("FileCleanupConsumer", () => {
  let tx: DeepMockProxy<Prisma.TransactionClient>;
  let definition: ConsumerDefinition<FileDeleted, Prisma.TransactionClient>;

  beforeEach(async () => {
    tx = mockDeep<Prisma.TransactionClient>();
    tx.recipe.updateMany.mockResolvedValue({ count: 2 });
    const consumers = {
      register: jest.fn(
        async (
          d: ConsumerDefinition<FileDeleted, Prisma.TransactionClient>,
        ) => {
          definition = d;
        },
      ),
    } as unknown as MessageConsumers;
    await new FileCleanupConsumer(consumers).onModuleInit();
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
      tx: tx as Prisma.TransactionClient,
    } as ReceivedMessage<FileDeleted, Prisma.TransactionClient>);
    expect(tx.recipe.updateMany).toHaveBeenCalledWith({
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
