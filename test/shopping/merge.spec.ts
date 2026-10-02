import { Prisma } from "@prisma/client";
import {
  applyPlan,
  normalise,
  planMerge,
  type Contribution,
  type LineState,
} from "../../src/shopping/merge";

const D = (v: string | number) => new Prisma.Decimal(v);
const ONION = "onion";
let seq = 0;
const line = (over: Partial<LineState>): LineState => ({
  id: `l${++seq}`,
  ingredientId: ONION,
  dimensionKey: "MASS",
  quantity: D(100),
  ticked: false,
  createdAt: new Date(Date.UTC(2026, 9, 1, 0, 0, seq)),
  ...over,
});
const c = (
  amount: string | null,
  unit: Contribution["unit"],
  ingredientId = ONION,
): Contribution => ({
  ingredientId,
  amount: amount === null ? null : D(amount),
  unit,
});

describe("normalise", () => {
  it("converts kg to g and l to ml, keeps other units", () => {
    expect(normalise(D("1.5"), "KG")).toEqual({
      dimensionKey: "MASS",
      quantity: D(1500),
    });
    expect(normalise(D("0.25"), "L")).toEqual({
      dimensionKey: "VOLUME",
      quantity: D(250),
    });
    expect(normalise(D(2), "PIECE")).toEqual({
      dimensionKey: "PIECE",
      quantity: D(2),
    });
    expect(normalise(null, "PIECE")).toEqual({
      dimensionKey: "NONE",
      quantity: null,
    });
    expect(normalise(D(2), null)).toEqual({
      dimensionKey: "NONE",
      quantity: null,
    });
  });
});

describe("planMerge", () => {
  it("adds g and kg into one unticked mass line", () => {
    const plan = planMerge(
      [line({ id: "a", quantity: D(300) })],
      c("0.5", "KG"),
    );
    expect(plan).toEqual({
      kind: "update",
      lineId: "a",
      dimensionKey: "MASS",
      quantity: D(800),
    });
  });

  it("creates a new line next to a ticked one", () => {
    const plan = planMerge([line({ ticked: true })], c("200", "G"));
    expect(plan).toEqual({
      kind: "create",
      dimensionKey: "MASS",
      quantity: D(200),
    });
  });

  it("keeps units that don't convert on separate lines", () => {
    const plan = planMerge([line({ quantity: D(300) })], c("2", "PIECE"));
    expect(plan).toEqual({
      kind: "create",
      dimensionKey: "PIECE",
      quantity: D(2),
    });
  });

  it("merges into the oldest matching unticked line", () => {
    const older = line({ id: "old" });
    const newer = line({ id: "new" });
    expect(planMerge([newer, older], c("1", "G"))).toMatchObject({
      lineId: "old",
    });
  });

  it("never merges across ingredients", () => {
    expect(planMerge([line({})], c("1", "G", "leek")).kind).toBe("create");
  });

  describe("amount-less contributions", () => {
    it("join a mass line before a volume or count line", () => {
      const lines = [
        line({ id: "pc", dimensionKey: "PIECE", quantity: D(2) }),
        line({ id: "ml", dimensionKey: "VOLUME", quantity: D(10) }),
        line({ id: "g", dimensionKey: "MASS", quantity: D(5) }),
      ];
      expect(planMerge(lines, c(null, null))).toEqual({
        kind: "update",
        lineId: "g",
        dimensionKey: "MASS",
        quantity: D(5),
      });
    });

    it("pick unit codes A–Z when there is no mass or volume", () => {
      const lines = [
        line({ id: "pc", dimensionKey: "PIECE", quantity: D(2) }),
        line({ id: "cl", dimensionKey: "CLOVE", quantity: D(1) }),
      ];
      expect(planMerge(lines, c(null, null))).toMatchObject({ lineId: "cl" });
    });

    it("create a line without quantity otherwise (ticked lines don't count)", () => {
      expect(planMerge([line({ ticked: true })], c(null, null))).toEqual({
        kind: "create",
        dimensionKey: "NONE",
        quantity: null,
      });
    });

    it("a line without an amount takes the next amount", () => {
      const bare = line({ id: "bare", dimensionKey: "NONE", quantity: null });
      expect(planMerge([bare], c("5", "G"))).toEqual({
        kind: "update",
        lineId: "bare",
        dimensionKey: "MASS",
        quantity: D(5),
      });
    });
  });

  it("can plan several contributions in a row (0.5 + 0.5 leek)", () => {
    let lines: LineState[] = [];
    const first = c("0.5", "PIECE", "leek");
    const p1 = planMerge(lines, first);
    lines = applyPlan(lines, first, p1, "new-1", new Date());
    const p2 = planMerge(lines, first);
    expect(p2).toEqual({
      kind: "update",
      lineId: "new-1",
      dimensionKey: "PIECE",
      quantity: D(1),
    });
  });
});
