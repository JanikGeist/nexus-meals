import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { ProblemException, problemType } from "@nexusofconstructs/http";
import type { Ingredient, IngredientName, Prisma } from "@prisma/client";
import { escapeLike } from "../common/like";
import { isUniqueViolation } from "../common/prisma-errors";
import { PrismaService } from "../prisma/prisma.service";
import { repointLines } from "../shopping/store";
import type {
  CreatePrivateIngredientDto,
  IngredientScope,
  SearchIngredientsDto,
  UpdatePrivateIngredientDto,
} from "./dto/ingredient.dto";
import type {
  IngredientHit,
  IngredientUsage,
  PrivateIngredientView,
  RemovedFromRecipes,
  UpdatedRecipes,
} from "./dto/ingredient-response.dto";
import {
  GLOBAL_SCOPE,
  PRIVATE_LOCALE,
  displayName,
  foldName,
  nameRow,
} from "./ingredient-names";

export const DEFAULT_SEARCH_LIMIT = 20;
/** Rows fetched before ranking; above the size of the curated catalog. */
const SEARCH_CANDIDATES = 500;
/** Private ingredients per user (TKT-128). */
export const MAX_PRIVATE_INGREDIENTS = 500;

type WithNames = Ingredient & { names: IngredientName[] };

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

  /**
   * Global ingredients first, then private ones; within each, names that
   * start with the query before names that only contain it; then A–Z, then id.
   *
   * Names are matched in `ingredient_names` with the scope inside the filter
   * (its (scope_key, name) index): a prefix match first, and the slower
   * contains match only when the prefix hits can't fill the best-ranked group
   * on their own, since a contains hit would otherwise never be shown.
   */
  async search(
    userId: string,
    query: SearchIngredientsDto,
  ): Promise<IngredientHit[]> {
    const q = query.q ?? "";
    const scope = query.scope ?? "all";
    const limit = query.limit ?? DEFAULT_SEARCH_LIMIT;
    const scopeKeys = scopeKeysFor(userId, scope);

    let candidates = await this.candidates(
      scopeKeys,
      q ? { startsWith: escapeLike(q) } : undefined,
    );
    const topGroup = candidates.filter(
      (i) => scope !== "all" || i.ownerUserId === null,
    );
    if (q && topGroup.length < limit) {
      candidates = candidates.concat(
        await this.candidates(
          scopeKeys,
          { contains: escapeLike(q) },
          candidates.map((i) => i.id),
        ),
      );
    }

    const folded = foldName(q);
    return candidates
      .map((ingredient) => ({
        ingredient,
        name: displayName(ingredient),
        rank: [
          ingredient.ownerUserId === null ? 0 : 1,
          Math.min(
            ...ingredient.names.map((n) => matchQuality(n.name, folded)),
          ),
        ],
      }))
      .sort(
        (a, b) =>
          a.rank[0]! - b.rank[0]! ||
          a.rank[1]! - b.rank[1]! ||
          a.name.localeCompare(b.name, "en", { sensitivity: "base" }) ||
          (a.ingredient.id < b.ingredient.id ? -1 : 1),
      )
      .slice(0, limit)
      .map(({ ingredient, name }) => toHit(ingredient, name));
  }

  /**
   * Up to SEARCH_CANDIDATES ingredients of these scopes with a name matching
   * `match` (every name when it is undefined), by name, then id.
   */
  private async candidates(
    scopeKeys: string[],
    match: Prisma.StringFilter | undefined,
    exclude: string[] = [],
  ): Promise<WithNames[]> {
    const names = await this.prisma.ingredientName.findMany({
      where: {
        scopeKey: { in: scopeKeys },
        ...(match ? { name: match } : {}),
        ...(exclude.length > 0 ? { ingredientId: { notIn: exclude } } : {}),
      },
      select: { ingredientId: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: SEARCH_CANDIDATES,
    });
    const ids = [...new Set(names.map((n) => n.ingredientId))];
    if (ids.length === 0) return [];
    return this.prisma.ingredient.findMany({
      where: { id: { in: ids } },
      include: { names: true },
    });
  }

  /** A name equal to a global ingredient's is allowed; equal to another of the user's is 409. */
  async createPrivate(
    userId: string,
    dto: CreatePrivateIngredientDto,
  ): Promise<PrivateIngredientView> {
    // Counted without a lock: parallel creates can pass the cap by a few,
    // which is fine for a guard against unbounded growth.
    const owned = await this.prisma.ingredient.count({
      where: { ownerUserId: userId },
    });
    if (owned >= MAX_PRIVATE_INGREDIENTS) {
      throw new ProblemException({
        status: 400,
        type: problemType("ingredient-limit"),
        title: "Too many own ingredients",
        detail: `At most ${MAX_PRIVATE_INGREDIENTS} own ingredients; delete unused ones or use the catalog`,
      });
    }
    try {
      const ingredient = await this.prisma.ingredient.create({
        data: {
          ownerUserId: userId,
          defaultUnit: dto.defaultUnit ?? null,
          names: { create: nameRow(userId, PRIVATE_LOCALE, dto.name) },
        },
        include: { names: true },
      });
      return toPrivateView(ingredient, 0);
    } catch (err) {
      throw duplicateName(err);
    }
  }

  async updatePrivate(
    userId: string,
    id: string,
    dto: UpdatePrivateIngredientDto,
  ): Promise<PrivateIngredientView> {
    await this.getOwnPrivate(userId, id);
    try {
      await this.prisma.$transaction(async (tx) => {
        if (dto.name !== undefined) {
          await tx.ingredientName.update({
            where: {
              ingredientId_locale: { ingredientId: id, locale: PRIVATE_LOCALE },
            },
            data: nameRow(userId, PRIVATE_LOCALE, dto.name),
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
    const updated = await this.getOwnPrivate(userId, id);
    const counts = await this.recipeCounts([id]);
    return toPrivateView(updated, counts.get(id) ?? 0);
  }

  async listMine(userId: string): Promise<PrivateIngredientView[]> {
    const mine = await this.prisma.ingredient.findMany({
      where: { ownerUserId: userId },
      include: { names: true },
    });
    const counts = await this.recipeCounts(mine.map((i) => i.id));
    return mine
      .map((i) => toPrivateView(i, counts.get(i.id) ?? 0))
      .sort((a, b) =>
        a.name.localeCompare(b.name, "en", { sensitivity: "base" }),
      );
  }

  /** The user's recipes that use one of their private ingredients. */
  async usage(userId: string, id: string): Promise<IngredientUsage[]> {
    await this.getOwnPrivate(userId, id);
    const lines = await this.prisma.recipeIngredient.findMany({
      where: { ingredientId: id },
      distinct: ["recipeId"],
      select: { recipe: { select: { id: true, title: true } } },
    });
    return lines
      .map((l) => ({ recipeId: l.recipe.id, title: l.recipe.title }))
      .sort((a, b) =>
        a.title.localeCompare(b.title, "en", { sensitivity: "base" }),
      );
  }

  /** Recipe lines go with it (FK cascade); the recipes stay. */
  async deletePrivate(userId: string, id: string): Promise<RemovedFromRecipes> {
    await this.getOwnPrivate(userId, id);
    return this.prisma.$transaction(async (tx) => {
      const removedFromRecipes = await countRecipes(tx, id);
      await tx.ingredient.delete({ where: { id } });
      return { removedFromRecipes };
    });
  }

  /**
   * Re-points every line of a private ingredient to a global one and deletes
   * the private one, in one transaction. A recipe that already had the global
   * ingredient keeps both lines; shopping lines are re-pointed and merged.
   */
  async replaceWithGlobal(
    userId: string,
    id: string,
    globalIngredientId: string,
  ): Promise<UpdatedRecipes> {
    await this.getOwnPrivate(userId, id);
    const target = await this.prisma.ingredient.findFirst({
      where: { id: globalIngredientId, ownerUserId: null },
      select: { id: true },
    });
    if (!target) {
      throw new BadRequestException(
        "globalIngredientId is not a global ingredient",
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const updatedRecipes = await countRecipes(tx, id);
      await tx.recipeIngredient.updateMany({
        where: { ingredientId: id },
        data: { ingredientId: globalIngredientId },
      });
      // The user's shopping lines follow; unticked lines that now share
      // ingredient and unit merge.
      await repointLines(tx, userId, id, globalIngredientId);
      await tx.ingredient.delete({ where: { id } });
      return { updatedRecipes };
    });
  }

  /** Recipes (not lines) using each ingredient, across all owners. */
  async recipeCounts(ingredientIds: string[]): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (ingredientIds.length === 0) return counts;
    const pairs = await this.prisma.recipeIngredient.findMany({
      where: { ingredientId: { in: ingredientIds } },
      distinct: ["ingredientId", "recipeId"],
      select: { ingredientId: true },
    });
    for (const { ingredientId } of pairs) {
      counts.set(ingredientId, (counts.get(ingredientId) ?? 0) + 1);
    }
    return counts;
  }

  /** 404 for global ingredients and other users' private ones alike. */
  private async getOwnPrivate(userId: string, id: string): Promise<WithNames> {
    const ingredient = await this.prisma.ingredient.findFirst({
      where: { id, ownerUserId: userId },
      include: { names: true },
    });
    if (!ingredient) throw new NotFoundException("Ingredient not found");
    return ingredient;
  }
}

/**
 * How well a name matches the folded query: 0 exact ("Butter" for "butter"),
 * 1 starts with it, 2 a word starts with it ("Paprika rot" for "rot"), 3 it
 * only appears inside ("Rinderhackfleisch" for "hack"). Without this, exact
 * hits lost to other prefix matches sorted A–Z by their English name.
 */
export function matchQuality(name: string, folded: string): number {
  if (!folded) return 0;
  const n = foldName(name);
  if (n === folded) return 0;
  if (n.startsWith(folded)) return 1;
  if (n.split(/[\s/,(-]+/).some((w) => w.startsWith(folded))) return 2;
  return 3;
}

/** The name scope keys a search scope covers (see IngredientName.scopeKey). */
function scopeKeysFor(userId: string, scope: IngredientScope): string[] {
  switch (scope) {
    case "global":
      return [GLOBAL_SCOPE];
    case "private":
      return [userId];
    default:
      return [GLOBAL_SCOPE, userId];
  }
}

async function countRecipes(
  tx: Prisma.TransactionClient,
  ingredientId: string,
): Promise<number> {
  const recipes = await tx.recipeIngredient.findMany({
    where: { ingredientId },
    distinct: ["recipeId"],
    select: { recipeId: true },
  });
  return recipes.length;
}

export function duplicateName(err: unknown): unknown {
  return isUniqueViolation(err)
    ? new ConflictException("An ingredient with that name already exists")
    : err;
}

function toHit(ingredient: WithNames, name: string): IngredientHit {
  const hit: IngredientHit = {
    id: ingredient.id,
    name,
    scope: ingredient.ownerUserId === null ? "GLOBAL" : "PRIVATE",
    defaultUnit: ingredient.defaultUnit,
  };
  if (ingredient.ownerUserId === null) {
    const de = ingredient.names.find((n) => n.locale === "de");
    const en = ingredient.names.find((n) => n.locale === "en");
    if (de) hit.nameDe = de.name;
    if (en) hit.nameEn = en.name;
  }
  return hit;
}

function toPrivateView(
  ingredient: WithNames,
  usageCount: number,
): PrivateIngredientView {
  return {
    id: ingredient.id,
    name: displayName(ingredient),
    defaultUnit: ingredient.defaultUnit,
    usageCount,
  };
}
