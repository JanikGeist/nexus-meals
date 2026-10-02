import { BadRequestException, Injectable } from "@nestjs/common";
import { escapeLike } from "../common/like";
import { PrismaService } from "../prisma/prisma.service";
import type {
  SuggestionList,
  SuggestionsQueryDto,
} from "./dto/suggestions.dto";
import { rankSuggestions } from "./suggestions";
import { WeeksService } from "./weeks.service";

/** Recipe suggestions for one meal on one day; the rules live in ./suggestions. */
@Injectable()
export class SuggestionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly weeks: WeeksService,
  ) {}

  async suggest(
    ownerUserId: string,
    isoYear: number,
    isoWeek: number,
    query: SuggestionsQueryDto,
  ): Promise<SuggestionList> {
    // An unedited week comes back with the templates, which is what it
    // would copy, so suggestions work there too.
    const week = await this.weeks.get(ownerUserId, isoYear, isoWeek);
    if (query.slotPosition >= week.slots.length) {
      throw new BadRequestException("No meal at that position");
    }
    const today = week.entries.filter((e) => e.day === query.day);
    const plannedThisWeek = new Map<string, number>();
    for (const e of week.entries) {
      if (e.recipeId) {
        plannedThisWeek.set(
          e.recipeId,
          (plannedThisWeek.get(e.recipeId) ?? 0) + 1,
        );
      }
    }
    const recipes = await this.prisma.recipe.findMany({
      where: {
        ownerUserId,
        kcalPerPortion: { gt: 0 },
        ...(query.q ? { title: { contains: escapeLike(query.q) } } : {}),
      },
      select: { id: true, title: true, kcalPerPortion: true },
    });
    return rankSuggestions({
      slots: week.slots.map((s) => ({
        kcalTarget: s.kcalTarget,
        hasEntries: s.id !== null && today.some((e) => e.weekSlotId === s.id),
      })),
      slotIndex: query.slotPosition,
      dayPlannedKcal: today.reduce((sum, e) => sum + e.kcal, 0),
      recipes,
      plannedThisWeek,
    });
  }
}
