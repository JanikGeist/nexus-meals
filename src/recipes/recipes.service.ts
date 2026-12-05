import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { ProblemException, problemType } from "@nexusofconstructs/http";
import { formatAmount, parseAmount } from "../common/amount";
import { excerpt } from "../common/excerpt";
import { escapeLike } from "../common/like";
import {
  FilesClient,
  FilesUnavailableError,
  type FileStream,
  type ImageSize,
} from "../files/files.client";
import { displayName } from "../ingredients/ingredient-names";
import { IngredientsService } from "../ingredients/ingredients.service";
import { ONE_OFF_NAME_MAX_LENGTH } from "../plan/dto/plan.dto";
import type { PlanUsage } from "../plan/dto/week-response.dto";
import { PrismaService } from "../prisma/prisma.service";
import type { QueryRecipesDto } from "./dto/query-recipes.dto";
import type {
  RecipePage,
  RecipeSummary,
  RecipeView,
} from "./dto/recipe-response.dto";
import type { SaveRecipeDto } from "./dto/save-recipe.dto";
import type { ReplaceRecipeContentDto } from "./dto/replace-recipe-content.dto";
import type { UpdateRecipeDto } from "./dto/update-recipe.dto";
import { rankRecipeHits } from "./search-rank";

export const DEFAULT_PAGE_SIZE = 24;
export const TITLE_MAX_LENGTH = 200;
const COPY_SUFFIX = " (copy)";

/** What the cover image may be; nexus-files' thumbnailer handles all of them. */
export const IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
];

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
  imageFileId: true,
  excerpt: true,
  updatedAt: true,
} satisfies Prisma.RecipeSelect;

@Injectable()
export class RecipesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ingredients: IngredientsService,
    private readonly files: FilesClient,
  ) {}

  async create(ownerUserId: string, dto: SaveRecipeDto): Promise<RecipeView> {
    await this.assertIngredientsUsable(ownerUserId, dto);
    if (dto.imageFileId)
      await this.assertOwnImage(ownerUserId, dto.imageFileId);
    const recipe = await this.prisma.recipe.create({
      data: {
        ownerUserId,
        ...fields(dto),
        lines: createLines(lines(dto)),
        steps: createSteps(steps(dto)),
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
        : [{ updatedAt: "desc" }, { id: "desc" }];

    if (!query.q) {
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
      return { items: items.map(toSummary), total, page, pageSize };
    }

    // With a search text the order is by relevance (title matches first, see
    // search-rank.ts), which SQL can't express here: rank all hits in code,
    // then load the summaries of the requested page.
    const hits = await this.prisma.recipe.findMany({
      where,
      select: { id: true, title: true, updatedAt: true },
    });
    const pageIds = rankRecipeHits(query.q, hits, query.sort ?? "updated")
      .slice((page - 1) * pageSize, page * pageSize)
      .map((h) => h.id);
    const rows = await this.prisma.recipe.findMany({
      where: { id: { in: pageIds }, ownerUserId },
      select: summaryFields,
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    const items = pageIds.flatMap((id) => {
      const row = byId.get(id);
      return row ? [toSummary(row)] : [];
    });
    return { items, total: hits.length, page, pageSize };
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
    const existing = await this.getOwned(ownerUserId, id);
    await this.assertIngredientsUsable(ownerUserId, dto);
    // Only a new image is checked: the current one was vetted when it was set.
    if (dto.imageFileId && dto.imageFileId !== existing.imageFileId) {
      await this.assertOwnImage(ownerUserId, dto.imageFileId);
    }
    const recipe = await this.prisma.$transaction(async (tx) => {
      await tx.recipeIngredient.deleteMany({ where: { recipeId: id } });
      await tx.recipeStep.deleteMany({ where: { recipeId: id } });
      return tx.recipe.update({
        where: { id },
        data: {
          ...fields(dto),
          lines: createLines(lines(dto)),
          steps: createSteps(steps(dto)),
        },
        include: withContent,
      });
    });
    return toView(recipe);
  }

  /**
   * Partial update: only the fields sent change (updatedAt is set explicitly
   * when only lines or steps do, as Prisma doesn't bump it for nested writes); lines and steps are replaced
   * only when sent; the cover image stays as it is.
   */
  async update(
    ownerUserId: string,
    id: string,
    { ifUpdatedAt, ...dto }: UpdateRecipeDto,
  ): Promise<RecipeView> {
    await this.getOwned(ownerUserId, id);
    for (const key of [
      "title",
      "basePortions",
      "kcalPerPortion",
      "ingredients",
      "steps",
    ] as const) {
      if (dto[key] === null) {
        throw new BadRequestException(`${key} can't be cleared`);
      }
    }
    if (dto.ingredients !== undefined) {
      await this.assertIngredientsUsable(ownerUserId, dto);
    }
    const data: Prisma.RecipeUpdateInput = {};
    if (dto.title !== undefined) data.title = dto.title;
    if (dto.descriptionMd !== undefined) {
      data.descriptionMd = dto.descriptionMd ?? null;
      data.excerpt = storedExcerpt(data.descriptionMd);
    }
    if (dto.basePortions !== undefined) data.basePortions = dto.basePortions;
    if (dto.kcalPerPortion !== undefined)
      data.kcalPerPortion = dto.kcalPerPortion;
    if (dto.timeMinutes !== undefined)
      data.timeMinutes = dto.timeMinutes ?? null;

    const recipe = await this.prisma.$transaction(async (tx) => {
      if (ifUpdatedAt !== undefined) {
        await this.holdVersion(tx, ownerUserId, id, ifUpdatedAt);
      }
      if (dto.ingredients !== undefined) {
        await tx.recipeIngredient.deleteMany({ where: { recipeId: id } });
        data.lines = createLines(lines(dto));
        data.updatedAt = new Date();
      }
      if (dto.steps !== undefined) {
        await tx.recipeStep.deleteMany({ where: { recipeId: id } });
        data.steps = createSteps(steps(dto));
        data.updatedAt = new Date();
      }
      return tx.recipe.update({ where: { id }, data, include: withContent });
    });
    return toView(recipe);
  }

  /**
   * The AI connector's content edit: description, ingredients and steps, each
   * replaced when sent. Same rules as update(), but with a mandatory version.
   */
  replaceContent(
    ownerUserId: string,
    id: string,
    dto: ReplaceRecipeContentDto,
  ): Promise<RecipeView> {
    if (
      dto.descriptionMd === undefined &&
      dto.ingredients === undefined &&
      dto.steps === undefined
    ) {
      throw new BadRequestException(
        "Send descriptionMd, ingredients or steps; there is nothing to change",
      );
    }
    return this.update(ownerUserId, id, dto);
  }

  /**
   * Inside the transaction: matches the recipe only at the version the caller
   * read and keeps its row locked until commit, so nothing can change it
   * between this check and the write. A mismatch rolls the transaction back.
   */
  private async holdVersion(
    tx: Prisma.TransactionClient,
    ownerUserId: string,
    id: string,
    ifUpdatedAt: string,
  ): Promise<void> {
    const expected = new Date(ifUpdatedAt);
    const held = await tx.recipe.updateMany({
      where: { id, ownerUserId, updatedAt: expected },
      data: { updatedAt: expected },
    });
    if (held.count > 0) return;
    const current = await tx.recipe.findFirst({
      where: { id, ownerUserId },
      select: { updatedAt: true },
    });
    if (!current) throw new NotFoundException("Recipe not found");
    throw new ProblemException({
      status: 409,
      type: problemType("recipe-changed"),
      title: "Recipe changed",
      detail:
        "The recipe changed since it was read. Read it again (meals_recipe) and apply the change again.",
      extensions: { updatedAt: current.updatedAt.toISOString() },
    });
  }

  /**
   * Plan entries of the recipe become one-off items first (name = title,
   * kcal as planned), so the plan's totals stay as they were.
   */
  async delete(ownerUserId: string, id: string): Promise<void> {
    const recipe = await this.getOwned(ownerUserId, id);
    await this.prisma.$transaction(async (tx) => {
      const planned = await tx.planEntry.findMany({
        where: { recipeId: id },
        distinct: ["portions"],
        select: { portions: true },
      });
      for (const { portions } of planned) {
        await tx.planEntry.updateMany({
          where: { recipeId: id, portions },
          data: {
            recipeId: null,
            portions: null,
            oneOffName: recipe.title.slice(0, ONE_OFF_NAME_MAX_LENGTH),
            oneOffKcal: recipe.kcalPerPortion * (portions ?? 1),
          },
        });
      }
      await tx.recipe.delete({ where: { id } });
    });
  }

  /** How many plan entries a delete would turn into one-offs. */
  async planUsage(ownerUserId: string, id: string): Promise<PlanUsage> {
    await this.getOwned(ownerUserId, id);
    return {
      entries: await this.prisma.planEntry.count({ where: { recipeId: id } }),
    };
  }

  async duplicate(ownerUserId: string, id: string): Promise<RecipeView> {
    const source = await this.getOwned(ownerUserId, id);
    const copy = await this.prisma.recipe.create({
      data: {
        ownerUserId,
        title: copyTitle(source.title),
        descriptionMd: source.descriptionMd,
        excerpt: source.excerpt,
        basePortions: source.basePortions,
        kcalPerPortion: source.kcalPerPortion,
        timeMinutes: source.timeMinutes,
        // The copy shares the photo; it stays in the owner's Files either way.
        imageFileId: source.imageFileId,
        lines: createLines(
          source.lines.map((l) => ({
            position: l.position,
            ingredientId: l.ingredientId,
            amount: l.amount,
            unit: l.unit,
            note: l.note,
          })),
        ),
        steps: createSteps(
          source.steps.map((s) => ({ position: s.position, text: s.text })),
        ),
      },
      include: withContent,
    });
    return toView(copy);
  }

  /** The cover image (or its thumbnail); 404 when there is none or it is gone. */
  async image(
    ownerUserId: string,
    id: string,
    size: ImageSize,
  ): Promise<FileStream> {
    const recipe = await this.prisma.recipe.findFirst({
      where: { id, ownerUserId },
      select: { imageFileId: true },
    });
    if (!recipe?.imageFileId) throw new NotFoundException("No image");
    const stream = await this.files.stream(recipe.imageFileId, size);
    if (!stream) throw new NotFoundException("No image");
    return stream;
  }

  /**
   * The cover must be an image in the caller's own Files. A missing file and
   * someone else's file get the same answer, so existence isn't leaked.
   */
  private async assertOwnImage(
    ownerUserId: string,
    fileId: string,
  ): Promise<void> {
    let file;
    try {
      file = await this.files.describe(fileId);
    } catch (err) {
      if (err instanceof FilesUnavailableError) {
        throw new ServiceUnavailableException(
          "Files are unavailable, try again later",
        );
      }
      throw err;
    }
    if (!file || file.ownerUserId !== ownerUserId) {
      throw new BadRequestException("imageFileId is not one of your files");
    }
    if (!IMAGE_TYPES.includes(file.contentType)) {
      throw new BadRequestException(
        `The cover must be a JPEG, PNG, WebP or GIF image, not ${file.contentType}`,
      );
    }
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
    dto: Pick<SaveRecipeDto, "ingredients">,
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
    excerpt: storedExcerpt(dto.descriptionMd ?? null),
    basePortions: dto.basePortions,
    kcalPerPortion: dto.kcalPerPortion,
    timeMinutes: dto.timeMinutes ?? null,
    imageFileId: dto.imageFileId ?? null,
  };
}

/**
 * Image URLs carry the file id's first characters, so the browser's cached
 * copy is never shown for a replaced image.
 */
function imageUrls(recipe: { id: string; imageFileId: string | null }) {
  if (!recipe.imageFileId) return { imageUrl: null, thumbnailUrl: null };
  const base = `/api/meals/recipes/${recipe.id}/image`;
  const v = recipe.imageFileId.slice(0, 8);
  return {
    imageUrl: `${base}?v=${v}`,
    thumbnailUrl: `${base}?size=thumb&v=${v}`,
  };
}

function toSummary(
  row: Prisma.RecipeGetPayload<{ select: typeof summaryFields }>,
): RecipeSummary {
  const { imageFileId: _file, excerpt: stored, ...rest } = row;
  void _file;
  return {
    ...rest,
    excerpt: stored || null,
    thumbnailUrl: imageUrls(row).thumbnailUrl,
  };
}

function lines(dto: Pick<SaveRecipeDto, "ingredients">) {
  return (dto.ingredients ?? []).map((l, position) => ({
    position,
    ingredientId: l.ingredientId,
    amount: l.amount == null ? null : parseAmount(l.amount),
    unit: l.unit ?? null,
    note: l.note ? l.note : null,
  }));
}

function steps(dto: Pick<SaveRecipeDto, "steps">) {
  return (dto.steps ?? []).map((text, position) => ({ position, text }));
}

/** Lines in one multi-row INSERT instead of one per line. */
function createLines(
  data: Prisma.RecipeIngredientCreateManyRecipeInput[],
): Prisma.RecipeIngredientCreateNestedManyWithoutRecipeInput {
  return data.length > 0 ? { createMany: { data } } : {};
}

/** Steps in one multi-row INSERT instead of one per step. */
function createSteps(
  data: Prisma.RecipeStepCreateManyRecipeInput[],
): Prisma.RecipeStepCreateNestedManyWithoutRecipeInput {
  return data.length > 0 ? { createMany: { data } } : {};
}

/**
 * What the excerpt column holds for a description: null without one, "" when
 * the description has nothing to preview (so the backfill can tell the two
 * apart from a row it hasn't seen yet).
 */
export function storedExcerpt(descriptionMd: string | null): string | null {
  if (descriptionMd === null || descriptionMd === "") return null;
  return excerpt(descriptionMd) ?? "";
}

function toView(recipe: RecipeRow): RecipeView {
  return {
    id: recipe.id,
    title: recipe.title,
    descriptionMd: recipe.descriptionMd,
    basePortions: recipe.basePortions,
    kcalPerPortion: recipe.kcalPerPortion,
    timeMinutes: recipe.timeMinutes,
    imageFileId: recipe.imageFileId,
    ...imageUrls(recipe),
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
