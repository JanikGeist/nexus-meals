import type { DelegationTokenService } from "@janikgeist/nexus-authz";
import {
  FilesClient,
  FilesUnavailableError,
} from "../../src/files/files.client";

const ID = "f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1";

describe("FilesClient", () => {
  const authHeader = jest.fn(() => ({ authorization: "Bearer t" }));
  const tokens = { authHeader } as unknown as DelegationTokenService;
  const client = new FilesClient(tokens);
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    fetchMock = jest.spyOn(global, "fetch");
  });
  afterEach(() => fetchMock.mockRestore());

  it("describes a file with the delegation token", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          ownerUserId: "u1",
          contentType: "image/png",
          filename: "a.png",
        }),
        { status: 200 },
      ),
    );
    await expect(client.describe(ID)).resolves.toEqual({
      ownerUserId: "u1",
      contentType: "image/png",
    });
    expect(fetchMock.mock.calls[0]![0]).toBe(
      `http://nexus-files:3000/internal/files/${ID}`,
    );
    expect((fetchMock.mock.calls[0]![1] as RequestInit).headers).toEqual({
      authorization: "Bearer t",
    });
  });

  it("addresses every token to nexus-files", async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response("{}", {
          status: 200,
          headers: { "content-type": "image/webp" },
        }),
    );
    await client.describe(ID).catch(() => undefined);
    await client.stream(ID, "full").catch(() => undefined);
    expect(authHeader.mock.calls.length).toBeGreaterThanOrEqual(2);
    for (const call of authHeader.mock.calls as unknown[][]) {
      expect(call[0]).toBe("nexus-files");
    }
  });

  it("returns null for a missing file and throws FilesUnavailableError otherwise", async () => {
    fetchMock.mockResolvedValueOnce(new Response("", { status: 404 }));
    await expect(client.describe(ID)).resolves.toBeNull();
    fetchMock.mockResolvedValueOnce(new Response("nope", { status: 403 }));
    await expect(client.describe(ID)).rejects.toThrow(FilesUnavailableError);
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(client.describe(ID)).rejects.toThrow(FilesUnavailableError);
  });

  it("streams the original or the thumbnail", async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response("webp", {
          status: 200,
          headers: { "content-type": "image/webp", "content-length": "4" },
        }),
    );
    const stream = await client.stream(ID, "thumb");
    expect(fetchMock.mock.calls[0]![0]).toBe(
      `http://nexus-files:3000/internal/files/${ID}/thumbnail`,
    );
    expect(stream).toMatchObject({
      contentType: "image/webp",
      contentLength: 4,
    });
    const chunks: Buffer[] = [];
    for await (const c of stream!.body) chunks.push(Buffer.from(c));
    expect(Buffer.concat(chunks).toString()).toBe("webp");

    await client.stream(ID, "full");
    expect(fetchMock.mock.calls[1]![0]).toBe(
      `http://nexus-files:3000/internal/files/${ID}/stream`,
    );
  });

  it("treats a gone or unreachable file as no image", async () => {
    fetchMock.mockResolvedValueOnce(new Response("", { status: 404 }));
    await expect(client.stream(ID, "full")).resolves.toBeNull();
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(client.stream(ID, "full")).resolves.toBeNull();
  });
});
