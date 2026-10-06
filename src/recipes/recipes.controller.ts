import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Response } from "express";
import {
  ApiBadRequestResponse,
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
} from "@janikgeist/nexus-authz";
import { McpTool } from "@janikgeist/nexus-authz/mcp";
import { PlanUsage } from "../plan/dto/week-response.dto";
import { ImageQueryDto } from "./dto/image-query.dto";
import { QueryRecipesDto } from "./dto/query-recipes.dto";
import { RecipePage, RecipeView } from "./dto/recipe-response.dto";
import { SaveRecipeDto } from "./dto/save-recipe.dto";
import { RecipesService } from "./recipes.service";

// Recipe ids are UUIDs; anything else is a 404 rather than a database lookup.
const ID =
  ":id([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})";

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
      "Use meals.recipe with an id for ingredients and steps.",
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
  get(@CurrentIdentity() identity: Identity, @Param("id") id: string) {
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
    @Param("id") id: string,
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
    @Param("id") id: string,
    @Body() dto: SaveRecipeDto,
  ) {
    return this.recipes.replace(identity.userId, id, dto);
  }

  @Delete(ID)
  @HttpCode(204)
  @ApiOperation({
    summary: "Delete a recipe; its plan entries become one-off items",
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  delete(@CurrentIdentity() identity: Identity, @Param("id") id: string) {
    return this.recipes.delete(identity.userId, id);
  }

  @Get(`${ID}/plan-usage`)
  @ApiOperation({
    summary: "How many plan entries become one-offs if the recipe is deleted",
  })
  @ApiOkResponse({ type: PlanUsage })
  @ApiNotFoundResponse()
  planUsage(@CurrentIdentity() identity: Identity, @Param("id") id: string) {
    return this.recipes.planUsage(identity.userId, id);
  }

  @Post(`${ID}/duplicate`)
  @ApiOperation({ summary: 'Copy a recipe as "<title> (copy)"' })
  @ApiCreatedResponse({ type: RecipeView })
  @ApiNotFoundResponse()
  duplicate(@CurrentIdentity() identity: Identity, @Param("id") id: string) {
    return this.recipes.duplicate(identity.userId, id);
  }
}
