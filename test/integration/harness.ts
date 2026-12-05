import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import { OIDC_CONFIG } from "@nexusofconstructs/authz";
import { createTestOidc } from "@nexusofconstructs/authz/testing";
import { AmqpConnection } from "@nexusofconstructs/messaging";
import {
  createTestBroker,
  createTestDatabase,
  type TestBroker,
} from "@nexusofconstructs/testing";
import { Readable } from "stream";
import { AppModule } from "../../src/app.module";
import { configureApp } from "../../src/app.setup";
import {
  FilesClient,
  type FileDescription,
} from "../../src/files/files.client";
import { PrismaService } from "../../src/prisma/prisma.service";

export const ALICE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const BOB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
/** Curates the global ingredient catalog (ROLE_ADMIN). */
export const ADMIN = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

export interface IntegrationApp {
  app: NestExpressApplication;
  prisma: PrismaService;
  broker: TestBroker;
  /** nexus-files' side: register a file before a recipe uses it as its image. */
  files: Map<string, FileDescription>;
  /** Signed identity headers of a browser session, verified for real. */
  as(userId: string): Record<string, string>;
  close(): Promise<void>;
}

/**
 * The real app on its own migrated MySQL database and broker vhost. Only the
 * OIDC issuer (a local test issuer the guard verifies against) and nexus-files
 * (another service, reached over HTTP) are stand-ins.
 */
export async function startApp(): Promise<IntegrationApp> {
  process.env["DATABASE_URL"] = await createTestDatabase();
  const broker = await createTestBroker();
  process.env["AMQP_URL"] = await broker.urlFor("meals");

  const oidc = await createTestOidc();
  const headers = new Map<string, Record<string, string>>();
  for (const userId of [ALICE, BOB, ADMIN]) {
    headers.set(
      userId,
      await oidc.headers({
        userId,
        email: `${userId.slice(0, 5)}@example.com`,
        username: userId.slice(0, 5),
        roles: userId === ADMIN ? ["ROLE_USER", "ROLE_ADMIN"] : ["ROLE_USER"],
      }),
    );
  }

  const files = new Map<string, FileDescription>();
  const filesClient: Pick<FilesClient, "describe" | "stream"> = {
    describe: (fileId) => Promise.resolve(files.get(fileId) ?? null),
    stream: (fileId) => {
      const file = files.get(fileId);
      return Promise.resolve(
        file
          ? {
              body: Readable.from(Buffer.from("image")),
              contentType: file.contentType,
              contentLength: 5,
            }
          : null,
      );
    },
  };

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(OIDC_CONFIG)
    .useValue(oidc.config)
    .overrideProvider(FilesClient)
    .useValue(filesClient)
    .compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.init();
  // Consumers declare their queues once the broker connection is up. Waiting
  // here keeps a short test file from closing the app mid-setup, which
  // amqp-connection-manager reports as an unhandled "Channel ended" error.
  const amqp = app.get(AmqpConnection);
  await Promise.all([
    amqp.consumeChannel.waitForConnect(),
    amqp.publishChannel.waitForConnect(),
  ]);

  return {
    app,
    prisma: app.get(PrismaService),
    broker,
    files,
    as(userId) {
      const set = headers.get(userId);
      if (!set) throw new Error(`no identity for ${userId}`);
      return set;
    },
    async close() {
      await app.close();
      await broker.close();
    },
  };
}

/** Polls `check` until it stops throwing (consumers attach asynchronously). */
export async function eventually<T>(
  check: () => Promise<T>,
  timeoutMs = 10_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}
