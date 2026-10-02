import { BadRequestException } from "@nestjs/common";
import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import type { PrismaService } from "../../src/prisma/prisma.service";
import { IngredientsService } from "../../src/ingredients/ingredients.service";

describe("IngredientsService.assertUsableBy", () => {
  let prisma: DeepMockProxy<PrismaService>;
  let service: IngredientsService;

  beforeEach(() => {
    prisma = mockDeep<PrismaService>();
    service = new IngredientsService(prisma as unknown as PrismaService);
  });

  it("asks only for global or the user's own ingredients", async () => {
    prisma.ingredient.findMany.mockResolvedValue([{ id: "a" }] as never);
    await service.assertUsableBy("user-1", ["a", "a"]);
    expect(prisma.ingredient.findMany).toHaveBeenCalledWith({
      where: {
        id: { in: ["a"] },
        OR: [{ ownerUserId: null }, { ownerUserId: "user-1" }],
      },
      select: { id: true },
    });
  });

  it("rejects another user's private ingredient like a missing one", async () => {
    // "theirs" exists but belongs to someone else, so the query doesn't return it.
    prisma.ingredient.findMany.mockResolvedValue([{ id: "global" }] as never);
    await expect(
      service.assertUsableBy("user-1", ["global", "theirs"]),
    ).rejects.toThrow(new BadRequestException("Unknown ingredient(s): theirs"));
  });

  it("does not query for an empty list", async () => {
    await service.assertUsableBy("user-1", []);
    expect(prisma.ingredient.findMany).not.toHaveBeenCalled();
  });
});
