import { NotFoundException, Param, type PipeTransform } from "@nestjs/common";

/**
 * One part of a week path (`weeks/:isoYear/:isoWeek`) as a number. A part that
 * doesn't have the shape is a 404, as when the route's inline pattern (no
 * longer possible with Express 5) didn't match; whether the week exists is the
 * service's 400.
 */
export function WeekPartParam(name: string, shape: RegExp): ParameterDecorator {
  const pipe: PipeTransform<string, number> = {
    transform(value: string): number {
      if (!shape.test(value)) throw new NotFoundException("Not found");
      return Number(value);
    },
  };
  return Param(name, pipe);
}
