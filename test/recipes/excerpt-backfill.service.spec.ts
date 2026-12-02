import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import type { PrismaService } from "../../src/prisma/prisma.service";
import { ExcerptBackfillService } from "../../src/recipes/excerpt-backfill.service";

describe("ExcerptBackfillService", () => {
  let prisma: DeepMockProxy<PrismaService>;
  let service: ExcerptBackfillService;

  beforeEach(() => {
    prisma = mockDeep<PrismaService>();
    prisma.recipe.updateMany.mockResolvedValue({ count: 1 });
    service = new ExcerptBackfillService(prisma as unknown as PrismaService);
  });

  it("stores the excerpt of recipes with a description and none yet, in batches", async () => {
    const batch = (from: number, n: number) =>
      Array.from({ length: n }, (_, i) => ({
        id: `r${from + i}`,
        descriptionMd: `**Soup** ${from + i}`,
      }));
    prisma.recipe.findMany
      .mockResolvedValueOnce(batch(0, 100) as never)
      .mockResolvedValueOnce(batch(100, 3) as never);

    await expect(service.run()).resolves.toBe(103);

    expect(prisma.recipe.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.recipe.findMany.mock.calls[0]![0]!.where).toEqual({
      excerpt: null,
      AND: [{ descriptionMd: { not: null } }, { descriptionMd: { not: "" } }],
    });
    expect(prisma.recipe.updateMany).toHaveBeenCalledWith({
      where: { id: "r0", excerpt: null },
      data: { excerpt: "Soup 0" },
    });
    expect(prisma.recipe.updateMany).toHaveBeenCalledTimes(103);
  });

  it("stores an empty excerpt when a description has nothing to preview", async () => {
    prisma.recipe.findMany.mockResolvedValueOnce([
      { id: "r1", descriptionMd: "![photo](x.png)" },
    ] as never);
    await service.run();
    expect(prisma.recipe.updateMany).toHaveBeenCalledWith({
      where: { id: "r1", excerpt: null },
      data: { excerpt: "" },
    });
  });

  it("reads once and writes nothing when every recipe has its excerpt", async () => {
    prisma.recipe.findMany.mockResolvedValueOnce([]);
    await expect(service.run()).resolves.toBe(0);
    expect(prisma.recipe.updateMany).not.toHaveBeenCalled();
  });
});
