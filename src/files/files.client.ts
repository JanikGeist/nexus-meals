import { Injectable, Logger } from "@nestjs/common";
import { Readable } from "stream";
import type { ReadableStream as WebReadableStream } from "stream/web";
import { ServiceTokenClient } from "@nexusofconstructs/authz";

const FILES_URL = process.env["FILES_URL"] ?? "http://nexus-files:3000";
const REQUEST_TIMEOUT_MS = Number.parseInt(
  process.env["FILES_TIMEOUT_MS"] ?? "10000",
  10,
);

/** What this service needs to know about a file before accepting it. */
export interface FileDescription {
  ownerUserId: string;
  contentType: string;
}

export type ImageSize = "full" | "thumb";

/** A file's bytes, ready to be piped to the browser. */
export interface FileStream {
  body: Readable;
  contentType: string;
  /** Null when nexus-files did not report a length. */
  contentLength: number | null;
}

/** nexus-files could not be reached or answered with an error. */
export class FilesUnavailableError extends Error {}

/**
 * Client for nexus-files, used for recipe cover images. The browser uploads
 * the image to nexus-files itself (into the user's Files, folder nexus/meals)
 * and sends the file id; this client checks that the id is the caller's image
 * and reads the bytes back, so the page loads them through this service and
 * keeps working once recipes are shared with people who don't own the file.
 *
 * nexus-meals must be listed in nexus-files' ALLOWED_CALLERS.
 */
@Injectable()
export class FilesClient {
  private readonly logger = new Logger(FilesClient.name);

  constructor(private readonly tokens: ServiceTokenClient) {}

  /** Owner and media type, or null when the file doesn't exist. */
  async describe(fileId: string): Promise<FileDescription | null> {
    let res: Response;
    try {
      res = await fetch(`${FILES_URL}/internal/files/${fileId}`, {
        headers: await this.tokens.authHeader("nexus-files"),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      throw new FilesUnavailableError(
        `nexus-files is unreachable: ${String(err)}`,
      );
    }
    if (res.status === 404) return null;
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new FilesUnavailableError(
        `nexus-files responded ${res.status}: ${text.slice(0, 200)}`,
      );
    }
    const body = (await res.json()) as Partial<FileDescription>;
    if (!body.ownerUserId) {
      throw new FilesUnavailableError(
        "nexus-files returned a file without an owner",
      );
    }
    return {
      ownerUserId: body.ownerUserId,
      contentType: body.contentType ?? "application/octet-stream",
    };
  }

  /**
   * The image's bytes (or its WebP thumbnail), or null when they are gone:
   * the user can delete the file in Files at any time, which is a normal
   * outcome, not a failure.
   */
  async stream(fileId: string, size: ImageSize): Promise<FileStream | null> {
    const path = size === "thumb" ? "thumbnail" : "stream";
    let res: Response;
    try {
      res = await fetch(`${FILES_URL}/internal/files/${fileId}/${path}`, {
        headers: await this.tokens.authHeader("nexus-files"),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      this.logger.warn(`Could not stream file ${fileId}: ${String(err)}`);
      return null;
    }
    if (!res.ok || !res.body) {
      if (res.status !== 404) {
        this.logger.warn(`nexus-files responded ${res.status} for ${fileId}`);
      }
      return null;
    }
    const length = Number.parseInt(res.headers.get("content-length") ?? "", 10);
    return {
      // fetch() returns a DOM-typed web stream; Node's stream/web is what
      // Readable.fromWeb accepts. Same object, two declarations.
      body: Readable.fromWeb(res.body as WebReadableStream<Uint8Array>),
      contentType:
        res.headers.get("content-type") ?? "application/octet-stream",
      contentLength: Number.isNaN(length) ? null : length,
    };
  }
}
