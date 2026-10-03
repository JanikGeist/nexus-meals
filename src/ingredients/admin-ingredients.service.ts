import { Injectable, NotFoundException } from "@nestjs/common";
import { escapeLike } from "../common/like";
import { PrismaService } from "../prisma/prisma.service";
import type {
  AdminCreateIngredientDto,
  AdminListIngredientsDto,
  AdminUpdateIngredientDto,
} from "./dto/ingredient.dto";
import type {
  AdminIngredientPage,
  AdminIngredientView,
} from "./dto/ingredient-response.dto";
import { GLOBAL_SCOPE, displayName, nameRow } from "./ingredient-names";
import { IngredientsService, duplicateName } from "./ingredients.service";

export const ADMIN_PAGE_SIZE = 50;

/**
 * Curation of the global catalog. Every query is pinned to global rows
 * (ownerUserId NULL): admins never see or change private ingredients.
 */
@Injectable()
export class AdminIngredientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ingredients: IngredientsService,
  ) {}

  async list(query: AdminListIngredientsDto): Promise<AdminIngredientPage> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? ADMIN_PAGE_SIZE;
    // The catalog is a few hundred rows: sort by display name in code.
    const all = await this.prisma.ingredient.findMany({
      where: {
        ownerUserId: null,
        ...(query.q
          ? { names: { some: { name: { contains: escapeLike(query.q) } } } }
          : {}),
      },
      include: { names: true },
    });
    all.sort((a, b) =>
      displayName(a).localeCompare(displayName(b), "en", {
        sensitivity: "base",
      }),
    );
    const slice = all.slice((page - 1) * pageSize, page * pageSize);
    const counts = await this.ingredients.recipeCounts(slice.map((i) => i.id));
    return {
      items: slice.map((i) => toAdminView(i, counts.get(i.id) ?? 0)),
      total: all.length,
      page,
      pageSize,
    };
  }

  async create(dto: AdminCreateIngredientDto): Promise<AdminIngredientView> {
    try {
      const ingredient = await this.prisma.ingredient.create({
        data: {
          ownerUserId: null,
          defaultUnit: dto.defaultUnit ?? null,
          names: {
            create: [
              nameRow(GLOBAL_SCOPE, "de", dto.nameDe),
              nameRow(GLOBAL_SCOPE, "en", dto.nameEn),
            ],
          },
        },
        include: { names: true },
      });
      return toAdminView(ingredient, 0);
    } catch (err) {
      throw duplicateName(err);
    }
  }

  async update(
    id: string,
    dto: AdminUpdateIngredientDto,
  ): Promise<AdminIngredientView> {
    await this.getGlobal(id);
    try {
      await this.prisma.$transaction(async (tx) => {
        for (const [locale, name] of [
          ["de", dto.nameDe],
          ["en", dto.nameEn],
        ] as const) {
          if (name === undefined) continue;
          const row = nameRow(GLOBAL_SCOPE, locale, name);
          await tx.ingredientName.upsert({
            where: { ingredientId_locale: { ingredientId: id, locale } },
            create: { ingredientId: id, ...row },
            update: row,
          });
        }
        if (dto.defaultUnit !== undefined) {
          await tx.ingredient.update({
            where: { id },
            data: { defaultUnit: dto.defaultUnit },
          });
        }
      });
    } catch (err) {
      throw duplicateName(err);
    }
    const updated = await this.getGlobal(id);
    const counts = await this.ingredients.recipeCounts([id]);
    return toAdminView(updated, counts.get(id) ?? 0);
  }

  /** A private ingredient's id is a 404 here, like a missing one. */
  private async getGlobal(id: string) {
    const ingredient = await this.prisma.ingredient.findFirst({
      where: { id, ownerUserId: null },
      include: { names: true },
    });
    if (!ingredient) throw new NotFoundException("Ingredient not found");
    return ingredient;
  }
}

function toAdminView(
  ingredient: {
    id: string;
    defaultUnit: string | null;
    source: string | null;
    sourceCode: string | null;
    sourceVersion: string | null;
    names: { locale: string; name: string }[];
  },
  usageCount: number,
): AdminIngredientView {
  const name = (locale: string) =>
    ingredient.names.find((n) => n.locale === locale)?.name ?? null;
  return {
    id: ingredient.id,
    nameDe: name("de"),
    nameEn: name("en"),
    defaultUnit: ingredient.defaultUnit,
    source: ingredient.source,
    sourceCode: ingredient.sourceCode,
    sourceVersion: ingredient.sourceVersion,
    usageCount,
  };
}
