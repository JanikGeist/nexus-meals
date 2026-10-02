import { validateSync } from "class-validator";
import {
  IsUnitCode,
  UNIT_CODES,
  UNIT_DIMENSION,
  isUnitCode,
} from "../../src/units/units";

class Line {
  @IsUnitCode()
  unit!: string;
}

function errorsFor(unit: string) {
  const line = new Line();
  line.unit = unit;
  return validateSync(line);
}

describe("units", () => {
  it("has the fourteen fixed codes", () => {
    expect(UNIT_CODES).toEqual([
      "G",
      "KG",
      "ML",
      "L",
      "TSP",
      "TBSP",
      "PINCH",
      "PIECE",
      "CLOVE",
      "SLICE",
      "BUNCH",
      "PACK",
      "CAN",
      "CUP",
    ]);
  });

  it("converts only within mass and volume", () => {
    expect(UNIT_DIMENSION.KG).toEqual({ dimension: "MASS", factor: 1000 });
    expect(UNIT_DIMENSION.L).toEqual({ dimension: "VOLUME", factor: 1000 });
    const convertible = UNIT_CODES.filter((u) => UNIT_DIMENSION[u] !== null);
    expect(convertible).toEqual(["G", "KG", "ML", "L"]);
  });

  it("recognises unit codes", () => {
    expect(isUnitCode("TBSP")).toBe(true);
    expect(isUnitCode("tbsp")).toBe(false);
    expect(isUnitCode("Esslöffel")).toBe(false);
    expect(isUnitCode(3)).toBe(false);
  });

  it("validates DTO fields with IsUnitCode", () => {
    expect(errorsFor("CLOVE")).toHaveLength(0);
    const [error] = errorsFor("OUNCE");
    expect(error?.constraints?.["isIn"]).toContain(
      "unit must be one of: G, KG",
    );
  });
});
