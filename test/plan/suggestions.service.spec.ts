import { BadRequestException } from "@nestjs/common";
import { mockDeep, type DeepMockProxy } from "jest-mock-extended";
import type { PrismaService } from "../../src/prisma/prisma.service";
import { SuggestionsService } from "../../src/plan/suggestions.service";
import type { WeeksService } from "../../src/plan/weeks.service";
import type { WeekView } from "../../src/plan/dto/week-response.dto";

const OWNER = "sub-owner";

const entry = (
  id: string,
  slot: string,
  day: number,
  kcal: number,
  recipeId: string | null,
) => ({
  id,
  weekSlotId: slot,
  day,
  position: 0,
  kind: recipeId ? ("RECIPE" as const) : ("ONE_OFF" as const),
  recipeId,
  title: id,
  kcalPerPortion: null,
  portions: null,
  kcal,
});

const week = (over: Partial<WeekView> = {}): WeekView =>
  ({
    materialized: true,
    isoYear: 2026,
    isoWeek: 41,
    weekStart: "2026-10-05",
    from: "2026-10-05",
    to: "2026-10-11",
    days: [],
    slots: [
      { id: "b", name: "Breakfast", kcalTarget: 500, position: 0 },
      { id: "l", name: "Lunch", kcalTarget: 800, position: 1 },
      { id: "d", name: "Dinner", kcalTarget: 700, position: 2 },
    ],
    entries: [],
    totals: {} as WeekView["totals"],
    ...over,
  }) as WeekView;

describe("SuggestionsService", () => {
  let prisma: DeepMockProxy<PrismaService>;
  let weeks: DeepMockProxy<WeeksService>;
  let service: SuggestionsService;

  beforeEach(() => {
    prisma = mockDeep<PrismaService>();
    weeks = mockDeep<WeeksService>();
    prisma.recipe.findMany.mockResolvedValue([
      { id: "r1", title: "Curry", kcalPerPortion: 420 },
    ] as never);
    service = new SuggestionsService(
      prisma as unknown as PrismaService,
      weeks as unknown as WeeksService,
    );
  });

  it("aims dinner at 500 after a 1,000 kcal lunch and counts the week's plans", async () => {
    weeks.get.mockResolvedValue(
      week({
        entries: [
          entry("e1", "b", 3, 500, "r1"),
          entry("e2", "l", 3, 1000, null),
          entry("e3", "l", 4, 420, "r1"), // another day: not in the day's kcal
        ],
      }),
    );
    const r = await service.suggest(OWNER, 2026, 41, {
      day: 3,
      slotPosition: 2,
    });
    expect(r).toMatchObject({ targetKcal: 500, reservedKcal: 0 });
    expect(r.items[0]).toMatchObject({ recipeId: "r1", plannedThisWeek: 2 });
  });

  it("works for an unedited week (template slots without ids)", async () => {
    weeks.get.mockResolvedValue(
      week({
        materialized: false,
        slots: week().slots.map((s) => ({ ...s, id: null })),
      }),
    );
    const r = await service.suggest(OWNER, 2026, 41, {
      day: 1,
      slotPosition: 1,
    });
    expect(r).toMatchObject({ targetKcal: 800, reservedKcal: 1200 });
  });

  it("only reads the caller's recipes with kcal, filtered by title", async () => {
    weeks.get.mockResolvedValue(week());
    await service.suggest(OWNER, 2026, 41, {
      day: 1,
      slotPosition: 0,
      q: "cur_ry",
    });
    expect(prisma.recipe.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          ownerUserId: OWNER,
          kcalPerPortion: { gt: 0 },
          title: { contains: "cur\\_ry" },
        },
      }),
    );
  });

  it("refuses a meal position the week doesn't have", async () => {
    weeks.get.mockResolvedValue(week());
    await expect(
      service.suggest(OWNER, 2026, 41, { day: 1, slotPosition: 3 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
