import { NotFoundException, type PipeTransform } from "@nestjs/common";
import { ROUTE_ARGS_METADATA } from "@nestjs/common/constants";
import { WeekPartParam } from "../../src/plan/week-part.param";

/** The pipe WeekPartParam attaches to its parameter. */
function pipeOf(shape: RegExp): PipeTransform<string, number> {
  class Probe {
    handler(@WeekPartParam("part", shape) _part: number): void {}
  }
  const meta = Reflect.getMetadata(
    ROUTE_ARGS_METADATA,
    Probe,
    "handler",
  ) as Record<string, { pipes: PipeTransform<string, number>[] }>;
  return Object.values(meta)[0]!.pipes[0]!;
}

describe("WeekPartParam", () => {
  const year = pipeOf(/^\d{4}$/);
  const week = pipeOf(/^\d{1,2}$/);
  const meta = { type: "param" as const };

  it.each([
    ["2026", 2026],
    ["0026", 26],
  ])("reads the year %s as %d", (value, expected) => {
    expect(year.transform(value, meta)).toBe(expected);
  });

  it.each([
    ["1", 1],
    ["01", 1],
    ["53", 53],
  ])("reads the week %s as %d", (value, expected) => {
    expect(week.transform(value, meta)).toBe(expected);
  });

  it.each(["026", "20260", "2026x", "x2026", "", "-202"])(
    "answers the year %j with a 404",
    (value) => {
      expect(() => year.transform(value, meta)).toThrow(NotFoundException);
    },
  );

  it.each(["123", "1a", "", " 1", "-1"])(
    "answers the week %j with a 404",
    (value) => {
      expect(() => week.transform(value, meta)).toThrow(NotFoundException);
    },
  );
});
