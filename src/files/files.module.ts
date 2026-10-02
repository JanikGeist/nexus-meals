import { Module } from "@nestjs/common";
import { FileCleanupConsumer } from "./file-cleanup.consumer";
import { FilesClient } from "./files.client";

@Module({
  providers: [FilesClient, FileCleanupConsumer],
  exports: [FilesClient],
})
export class FilesModule {}
