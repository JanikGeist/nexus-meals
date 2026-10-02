import { Prisma } from "@prisma/client";
import { formatAmount, parseAmount } from "../../src/common/amount";
import { escapeLike } from "../../src/common/like";

describe("amounts", () => {
  it.each([
    ["0.5", "0.5"],
    [" 250 ", "250"],
    [0.25, "0.25"],
    ["1.000", "1"],
    ["9999999.999", "9999999.999"],
  ])("parses %p", (input, expected) => {
    expect(parseAmount(input)?.toString()).toBe(expected);
  });

  it.each([
    0,
    "0",
    "0.000",
    -1,
    "-1",
    "0.1234",
    0.1 + 0.2,
    "1e3",
    "10000000",
    "",
    "abc",
    null,
    NaN,
    Infinity,
  ])("rejects %p", (input) => {
    expect(parseAmount(input)).toBeNull();
  });

  it("formats without trailing zeros", () => {
    expect(formatAmount(new Prisma.Decimal("0.500"))).toBe("0.5");
    expect(formatAmount(new Prisma.Decimal("250.000"))).toBe("250");
    expect(formatAmount(null)).toBeNull();
  });
});

describe("escapeLike", () => {
  it("escapes the LIKE wildcards and the escape character", () => {
    expect(escapeLike("50%")).toBe("50\\%");
    expect(escapeLike("a_b")).toBe("a\\_b");
    expect(escapeLike("back\\slash")).toBe("back\\\\slash");
    expect(escapeLike("Lauch")).toBe("Lauch");
  });
});
