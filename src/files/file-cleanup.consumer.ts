import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import {
  EVENTS_EXCHANGE,
  MessageConsumers,
  PoisonMessageError,
} from "@janikgeist/nexus-messaging";
import { PrismaService } from "../prisma/prisma.service";

/** Published by nexus-files once a file's bytes are gone for good. */
export const FILE_DELETED = "files.file.deleted";

export interface FileDeleted {
  fileId: string;
}

/**
 * Clears the cover image of every recipe that used a file deleted in Files,
 * so a recipe never points at an image that can't load. The recipe stays.
 */
@Injectable()
export class FileCleanupConsumer implements OnModuleInit {
  private readonly logger = new Logger(FileCleanupConsumer.name);

  constructor(
    private readonly consumers: MessageConsumers,
    private readonly prisma: PrismaService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.consumers.register<FileDeleted>({
      purpose: "file-cleanup",
      bindings: [{ exchange: EVENTS_EXCHANGE, routingKey: FILE_DELETED }],
      validate: toFileDeleted,
      handle: async ({ data }) => {
        const cleared = await this.removeFile(data.fileId);
        if (cleared > 0) {
          this.logger.log(
            `file ${data.fileId} deleted: cleared the image of ${cleared} recipe(s)`,
          );
        }
      },
    });
  }

  /** Idempotent: a second run finds nothing to clear. */
  async removeFile(fileId: string): Promise<number> {
    const { count } = await this.prisma.recipe.updateMany({
      where: { imageFileId: fileId },
      data: { imageFileId: null },
    });
    return count;
  }
}

export function toFileDeleted(data: unknown): FileDeleted {
  const fileId = (data as { fileId?: unknown } | null)?.fileId;
  if (typeof fileId !== "string" || fileId === "") {
    throw new PoisonMessageError("files.file.deleted without a fileId");
  }
  return { fileId };
}
