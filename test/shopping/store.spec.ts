import { Prisma } from "@prisma/client";
import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import type { PrismaService } from "../../src/prisma/prisma.service";
import { repointLines } from "../../src/shopping/store";

const D = (v: string | number) => new Prisma.Decimal(v);

describe("repointLines (replace with global)", () => {
  let tx: DeepMockProxy<PrismaService>;

  beforeEach(() => {
    tx = mockDeep<PrismaService>();
    tx.shoppingList.findUnique.mockResolvedValue({ id: "list" } as never);
  });

  it("re-points the user's lines and merges unticked ones of the same unit", async () => {
    tx.shoppingLine.findMany.mockResolvedValue([
      { id: "a", dimensionKey: "MASS", quantity: D(200) },
      { id: "b", dimensionKey: "MASS", quantity: D(300) },
      { id: "c", dimensionKey: "PIECE", quantity: D(2) },
    ] as never);
    await repointLines(tx as never, "sub-owner", "private", "global");
    expect(tx.$queryRaw).toHaveBeenCalled();
    expect(tx.shoppingLine.updateMany).toHaveBeenCalledWith({
      where: { listId: "list", ingredientId: "private" },
      data: { ingredientId: "global" },
    });
    expect(tx.shoppingLine.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { listId: "list", ingredientId: "global", ticked: false },
      }),
    );
    expect(tx.shoppingLineSource.updateMany).toHaveBeenCalledWith({
      where: { lineId: { in: ["b"] } },
      data: { lineId: "a" },
    });
    expect(tx.shoppingLine.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ["b"] } },
    });
    expect(tx.shoppingLine.update).toHaveBeenCalledWith({
      where: { id: "a" },
      data: { quantity: D(500) },
    });
    expect(tx.shoppingLine.update).toHaveBeenCalledTimes(1);
  });

  it("does nothing for a user without a list", async () => {
    tx.shoppingList.findUnique.mockResolvedValue(null);
    await repointLines(tx as never, "sub-owner", "private", "global");
    expect(tx.shoppingLine.updateMany).not.toHaveBeenCalled();
  });
});
