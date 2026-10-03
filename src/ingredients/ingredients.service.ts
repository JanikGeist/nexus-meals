import { BadRequestException, Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";

@Injectable()
export class IngredientsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Throws 400 unless every id is a global ingredient or one of the user's
   * private ones. Another user's private ingredient is reported exactly like
   * a missing one, so its existence is not leaked.
   */
  async assertUsableBy(userId: string, ingredientIds: string[]): Promise<void> {
    const wanted = [...new Set(ingredientIds)];
    if (wanted.length === 0) return;
    const usable = await this.prisma.ingredient.findMany({
      where: {
        id: { in: wanted },
        OR: [{ ownerUserId: null }, { ownerUserId: userId }],
      },
      select: { id: true },
    });
    const found = new Set(usable.map((i) => i.id));
    const missing = wanted.filter((id) => !found.has(id));
    if (missing.length > 0) {
      throw new BadRequestException(
        `Unknown ingredient(s): ${missing.join(", ")}`,
      );
    }
  }
}
