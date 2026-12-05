import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Patch,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from "@nestjs/common";
import { UuidParam } from "@nexusofconstructs/http";
import type { Response } from "express";
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiParam,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import {
  CurrentIdentity,
  ForwardedIdentityGuard,
  type Identity,
} from "@nexusofconstructs/authz";
import { McpTool } from "@nexusofconstructs/authz/mcp";
import { PlanUsage } from "../plan/dto/week-response.dto";
import { CreateRecipeTextOnlyDto } from "./dto/create-recipe-text-only.dto";
import { ImageQueryDto } from "./dto/image-query.dto";
import { QueryRecipesDto } from "./dto/query-recipes.dto";
import { RecipePage, RecipeView } from "./dto/recipe-response.dto";
import { SaveRecipeDto } from "./dto/save-recipe.dto";
import { ReplaceRecipeContentDto } from "./dto/replace-recipe-content.dto";
import { UpdateRecipeDetailsDto } from "./dto/update-recipe-details.dto";
import { UpdateRecipeDto } from "./dto/update-recipe.dto";
import { RecipesService } from "./recipes.service";

// Recipe ids are UUIDs; anything else is a 404 rather than a database lookup.
const ID = ":id";

@ApiTags("recipes")
@Controller("recipes")
@UseGuards(ForwardedIdentityGuard)
export class RecipesController {
  constructor(private readonly recipes: RecipesService) {}

  @Post()
  @ApiOperation({
    summary: "Create a recipe with its ingredient lines and steps",
  })
  @ApiCreatedResponse({ type: RecipeView })
  @ApiBadRequestResponse({
    description: "Invalid body, or an ingredient the caller can't use",
  })
  create(@CurrentIdentity() identity: Identity, @Body() dto: SaveRecipeDto) {
    return this.recipes.create(identity.userId, dto);
  }

  // Registered before every `:id` route: the first match wins.
  @Post("text-only")
  @ApiOperation({
    summary:
      "Create a recipe without a cover image; the AI connector's `recipe_create`",
  })
  @ApiCreatedResponse({ type: RecipeView })
  @ApiBadRequestResponse({
    description:
      "Invalid body (imageFileId is not accepted), or an ingredient the caller can't use",
  })
  @McpTool({
    name: "recipe_create",
    description:
      "Saves a new recipe in the user's recipe book. Before calling: ask the user for kcalPerPortion and basePortions if they didn't say them " +
      "(never estimate kcal), find every ingredient with meals_ingredients and create missing ones with meals_ingredient_create. " +
      "Each ingredients line needs an ingredientId (the id from meals_ingredients); amount needs a unit code (meals_units), a unit alone is fine (e.g. PINCH); " +
      'note is free text like "sliced". descriptionMd is Markdown; steps are plain text, one per step, in order. ' +
      "Cover images can only be added in the web app.",
    scope: "meals:write",
  })
  createTextOnly(
    @CurrentIdentity() identity: Identity,
    @Body() dto: CreateRecipeTextOnlyDto,
  ) {
    return this.recipes.create(identity.userId, dto);
  }

  @Get()
  @ApiOperation({
    summary: "List the caller's recipes (search, sort, pagination)",
  })
  @ApiOkResponse({ type: RecipePage })
  @McpTool({
    name: "recipes",
    description:
      "Searches the user's recipe book. q matches the title or any ingredient name (e.g. q=lentils). " +
      "Returns a page of summaries (id, title, kcal per portion, portions); pass page and pageSize (default 24) for more. " +
      "Use meals_recipe with an id for ingredients and steps.",
  })
  list(@CurrentIdentity() identity: Identity, @Query() query: QueryRecipesDto) {
    return this.recipes.list(identity.userId, query);
  }

  @Get(ID)
  @ApiOperation({ summary: "Get one recipe" })
  @ApiOkResponse({ type: RecipeView })
  @ApiNotFoundResponse()
  @ApiParam({ name: "id", format: "uuid" })
  @McpTool({
    name: "recipe",
    description:
      "One of the user's recipes by id: description (Markdown), ingredient lines with amounts and unit codes, ordered steps, kcal per portion.",
  })
  get(@CurrentIdentity() identity: Identity, @UuidParam("id") id: string) {
    return this.recipes.get(identity.userId, id);
  }

  @Get(`${ID}/image`)
  @ApiOperation({
    summary: "The recipe's cover image (size=thumb: a small WebP thumbnail)",
  })
  @ApiOkResponse({ description: "The image bytes" })
  @ApiNotFoundResponse({
    description: "No recipe, no cover, or the file is gone",
  })
  async image(
    @CurrentIdentity() identity: Identity,
    @UuidParam("id") id: string,
    @Query() query: ImageQueryDto,
    @Res() res: Response,
  ) {
    const image = await this.recipes.image(
      identity.userId,
      id,
      query.size ?? "full",
    );
    res.setHeader("Content-Type", image.contentType);
    if (image.contentLength !== null) {
      res.setHeader("Content-Length", String(image.contentLength));
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    // The URL changes with the image (?v=), so caching an hour is safe; short
    // enough that access ends soon once recipes can be shared and unshared.
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.on("close", () => {
      if (!image.body.destroyed) image.body.destroy();
    });
    image.body.on("error", () => res.destroy());
    image.body.pipe(res);
  }

  @Put(ID)
  @ApiOperation({ summary: "Replace a recipe, including all lines and steps" })
  @ApiOkResponse({ type: RecipeView })
  @ApiBadRequestResponse({
    description: "Invalid body, or an ingredient the caller can't use",
  })
  @ApiNotFoundResponse()
  replace(
    @CurrentIdentity() identity: Identity,
    @UuidParam("id") id: string,
    @Body() dto: SaveRecipeDto,
  ) {
    return this.recipes.replace(identity.userId, id, dto);
  }

  @Patch(ID)
  @ApiOperation({
    summary:
      "Change some fields of a recipe; ingredients/steps replace their list when sent, the cover stays",
  })
  @ApiOkResponse({ type: RecipeView })
  @ApiBadRequestResponse({
    description:
      "Invalid body, a required field set to null, or an ingredient the caller can't use",
  })
  @ApiNotFoundResponse()
  @ApiConflictResponse({
    description:
      "ifUpdatedAt is given and the recipe changed since (problem type recipe-changed)",
  })
  @ApiParam({ name: "id", format: "uuid" })
  update(
    @CurrentIdentity() identity: Identity,
    @UuidParam("id") id: string,
    @Body() dto: UpdateRecipeDto,
  ) {
    return this.recipes.update(identity.userId, id, dto);
  }

  @Patch(`${ID}/details`)
  @ApiOperation({
    summary:
      "Change the scalar fields of a recipe (title, portions, kcal, time); never its content",
  })
  @ApiOkResponse({ type: RecipeView })
  @ApiBadRequestResponse({
    description: "Invalid body, or a required field set to null",
  })
  @ApiNotFoundResponse()
  @ApiConflictResponse({
    description:
      "ifUpdatedAt is given and the recipe changed since (problem type recipe-changed)",
  })
  @ApiParam({ name: "id", format: "uuid" })
  @McpTool({
    name: "recipe_update",
    description:
      "Changes the title, basePortions, kcalPerPortion or timeMinutes of one of the user's recipes (id from meals_recipes); only the fields passed change. " +
      "It never touches the description, ingredients, steps or the cover image: use meals_recipe_replace_content for those. " +
      "Pass ifUpdatedAt = the updatedAt from meals_recipe if you have read the recipe, so a parallel edit isn't overwritten. " +
      "Ask the user before changing kcalPerPortion; never estimate it.",
    scope: "meals:write",
    destructiveHint: true,
    idempotentHint: true,
  })
  updateDetails(
    @CurrentIdentity() identity: Identity,
    @UuidParam("id") id: string,
    @Body() dto: UpdateRecipeDetailsDto,
  ) {
    return this.recipes.update(identity.userId, id, dto);
  }

  @Patch(`${ID}/content`)
  @ApiOperation({
    summary:
      "Replace a recipe's description, ingredients and/or steps (each field sent replaces the stored one); needs the version the caller read",
  })
  @ApiOkResponse({ type: RecipeView })
  @ApiBadRequestResponse({
    description:
      "Invalid body, nothing to change, or an ingredient the caller can't use",
  })
  @ApiNotFoundResponse()
  @ApiConflictResponse({
    description:
      "The recipe changed since ifUpdatedAt (problem type recipe-changed)",
  })
  @ApiParam({ name: "id", format: "uuid" })
  @McpTool({
    name: "recipe_replace_content",
    description:
      "Replaces the description (Markdown), the ingredient lines and/or the steps of one of the user's recipes (id from meals_recipes). " +
      "Every field passed replaces the whole stored one, so send the complete new list (read it with meals_recipe first); fields left out stay. " +
      "Pass ifUpdatedAt = the updatedAt from meals_recipe; if the recipe changed since, the call is refused: read it again and redo the change. " +
      "The user approves every content change on an approval page first; if the result says approval is needed, tell them and call this " +
      "again with the same arguments once they approved.",
    scope: "meals:write",
    sensitive: true,
    preview: {
      path: "/api/meals/recipes/{id}",
      title: "title",
      details: ["kcalPerPortion", "basePortions"],
    },
    destructiveHint: true,
    idempotentHint: true,
  })
  replaceContent(
    @CurrentIdentity() identity: Identity,
    @UuidParam("id") id: string,
    @Body() dto: ReplaceRecipeContentDto,
  ) {
    return this.recipes.replaceContent(identity.userId, id, dto);
  }

  @Delete(ID)
  @HttpCode(204)
  @ApiOperation({
    summary: "Delete a recipe; its plan entries become one-off items",
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  @ApiParam({ name: "id", format: "uuid" })
  @McpTool({
    name: "recipe_delete",
    description:
      "Deletes one of the user's recipes for good (id from meals_recipes); its meal plan entries stay as one-off items with their kcal. " +
      "The user approves every deletion on an approval page first; if the result says approval is needed, tell them and call this " +
      "again with the same id once they approved.",
    scope: "meals:write",
    sensitive: true,
    preview: {
      path: "/api/meals/recipes/{id}",
      title: "title",
      details: ["kcalPerPortion", "timeMinutes"],
      consequence: {
        path: "/api/meals/recipes/{id}/plan-usage",
        count: "entries",
        text: "{count} meal plan entries become one-off items",
      },
    },
    destructiveHint: true,
    idempotentHint: true,
  })
  delete(@CurrentIdentity() identity: Identity, @UuidParam("id") id: string) {
    return this.recipes.delete(identity.userId, id);
  }

  @Get(`${ID}/plan-usage`)
  @ApiOperation({
    summary: "How many plan entries become one-offs if the recipe is deleted",
  })
  @ApiOkResponse({ type: PlanUsage })
  @ApiNotFoundResponse()
  @ApiParam({ name: "id", format: "uuid" })
  @McpTool({
    name: "recipe_plan_usage",
    description:
      "How many of the user's meal plan entries use a recipe (they become one-off items if it is deleted).",
  })
  planUsage(
    @CurrentIdentity() identity: Identity,
    @UuidParam("id") id: string,
  ) {
    return this.recipes.planUsage(identity.userId, id);
  }

  @Post(`${ID}/duplicate`)
  @ApiOperation({ summary: 'Copy a recipe as "<title> (copy)"' })
  @ApiCreatedResponse({ type: RecipeView })
  @ApiNotFoundResponse()
  duplicate(
    @CurrentIdentity() identity: Identity,
    @UuidParam("id") id: string,
  ) {
    return this.recipes.duplicate(identity.userId, id);
  }
}
