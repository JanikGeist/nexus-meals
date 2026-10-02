import { Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { formatAmount, parseAmount } from "../common/amount";
import { escapeLike } from "../common/like";
import { displayName } from "../ingredients/ingredient-names";
import { IngredientsService } from "../ingredients/ingredients.service";
import { PrismaService } from "../prisma/prisma.service";
import type { QueryRecipesDto } from "./dto/query-recipes.dto";
import type { RecipePage, RecipeView } from "./dto/recipe-response.dto";
import type { SaveRecipeDto } from "./dto/save-recipe.dto";

export const DEFAULT_PAGE_SIZE = 24;
export const TITLE_MAX_LENGTH = 200;
const COPY_SUFFIX = " (copy)";

const withContent = {
  lines: {
    orderBy: { position: "asc" },
    include: { ingredient: { include: { names: true } } },
  },
  steps: { orderBy: { position: "asc" } },
} satisfies Prisma.RecipeInclude;

type RecipeRow = Prisma.RecipeGetPayload<{ include: typeof withContent }>;

const summaryFields = {
  id: true,
  title: true,
  kcalPerPortion: true,
  basePortions: true,
  timeMinutes: true,
  updatedAt: true,
} satisfies Prisma.RecipeSelect;

@Injectable()
export class RecipesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ingredients: IngredientsService,
  ) {}

  async create(ownerUserId: string, dto: SaveRecipeDto): Promise<RecipeView> {
    await this.assertIngredientsUsable(ownerUserId, dto);
    const recipe = await this.prisma.recipe.create({
      data: {
        ownerUserId,
        ...fields(dto),
        lines: { create: lines(dto) },
        steps: { create: steps(dto) },
      },
      include: withContent,
    });
    return toView(recipe);
  }

  async list(ownerUserId: string, query: QueryRecipesDto): Promise<RecipePage> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
    const where: Prisma.RecipeWhereInput = { ownerUserId };
    if (query.q) {
      const contains = escapeLike(query.q);
      where.OR = [
        { title: { contains } },
        {
          lines: {
            some: {
              ingredient: { names: { some: { name: { contains } } } },
            },
          },
        },
      ];
    }
    const orderBy: Prisma.RecipeOrderByWithRelationInput[] =
      query.sort === "title"
        ? [{ title: "asc" }, { id: "asc" }]
        : [{ updatedAt: "desc" }, { id: "asc" }];

    const [total, items] = await this.prisma.$transaction([
      this.prisma.recipe.count({ where }),
      this.prisma.recipe.findMany({
        where,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: summaryFields,
      }),
    ]);
    return { items, total, page, pageSize };
  }

  async get(ownerUserId: string, id: string): Promise<RecipeView> {
    return toView(await this.getOwned(ownerUserId, id));
  }

  /** Full replace: fields, lines and steps all come from the body. */
  async replace(
    ownerUserId: string,
    id: string,
    dto: SaveRecipeDto,
  ): Promise<RecipeView> {
    await this.getOwned(ownerUserId, id);
    await this.assertIngredientsUsable(ownerUserId, dto);
    const recipe = await this.prisma.$transaction(async (tx) => {
      await tx.recipeIngredient.deleteMany({ where: { recipeId: id } });
      await tx.recipeStep.deleteMany({ where: { recipeId: id } });
      return tx.recipe.update({
        where: { id },
        data: {
          ...fields(dto),
          lines: { create: lines(dto) },
          steps: { create: steps(dto) },
        },
        include: withContent,
      });
    });
    return toView(recipe);
  }

  async delete(ownerUserId: string, id: string): Promise<void> {
    await this.getOwned(ownerUserId, id);
    await this.prisma.recipe.delete({ where: { id } });
  }

  async duplicate(ownerUserId: string, id: string): Promise<RecipeView> {
    const source = await this.getOwned(ownerUserId, id);
    const copy = await this.prisma.recipe.create({
      data: {
        ownerUserId,
        title: copyTitle(source.title),
        descriptionMd: source.descriptionMd,
        basePortions: source.basePortions,
        kcalPerPortion: source.kcalPerPortion,
        timeMinutes: source.timeMinutes,
        lines: {
          create: source.lines.map((l) => ({
            position: l.position,
            ingredientId: l.ingredientId,
            amount: l.amount,
            unit: l.unit,
            note: l.note,
          })),
        },
        steps: {
          create: source.steps.map((s) => ({
            position: s.position,
            text: s.text,
          })),
        },
      },
      include: withContent,
    });
    return toView(copy);
  }

  /** 404 (not 403) when the recipe belongs to someone else, so existence is not leaked. */
  private async getOwned(ownerUserId: string, id: string): Promise<RecipeRow> {
    const recipe = await this.prisma.recipe.findFirst({
      where: { id, ownerUserId },
      include: withContent,
    });
    if (!recipe) throw new NotFoundException("Recipe not found");
    return recipe;
  }

  private assertIngredientsUsable(
    ownerUserId: string,
    dto: SaveRecipeDto,
  ): Promise<void> {
    return this.ingredients.assertUsableBy(
      ownerUserId,
      (dto.ingredients ?? []).map((l) => l.ingredientId),
    );
  }
}

export function copyTitle(title: string): string {
  return title.slice(0, TITLE_MAX_LENGTH - COPY_SUFFIX.length) + COPY_SUFFIX;
}

function fields(dto: SaveRecipeDto) {
  return {
    title: dto.title,
    descriptionMd: dto.descriptionMd ?? null,
    basePortions: dto.basePortions,
    kcalPerPortion: dto.kcalPerPortion,
    timeMinutes: dto.timeMinutes ?? null,
  };
}

function lines(dto: SaveRecipeDto) {
  return (dto.ingredients ?? []).map((l, position) => ({
    position,
    ingredientId: l.ingredientId,
    amount: l.amount == null ? null : parseAmount(l.amount),
    unit: l.unit ?? null,
    note: l.note ? l.note : null,
  }));
}

function steps(dto: SaveRecipeDto) {
  return (dto.steps ?? []).map((text, position) => ({ position, text }));
}

function toView(recipe: RecipeRow): RecipeView {
  return {
    id: recipe.id,
    title: recipe.title,
    descriptionMd: recipe.descriptionMd,
    basePortions: recipe.basePortions,
    kcalPerPortion: recipe.kcalPerPortion,
    timeMinutes: recipe.timeMinutes,
    ingredients: recipe.lines.map((l) => ({
      ingredientId: l.ingredientId,
      name: displayName(l.ingredient),
      scope: l.ingredient.ownerUserId === null ? "GLOBAL" : "PRIVATE",
      amount: formatAmount(l.amount),
      unit: l.unit,
      note: l.note,
    })),
    steps: recipe.steps.map((s) => s.text),
    createdAt: recipe.createdAt,
    updatedAt: recipe.updatedAt,
  };
}
