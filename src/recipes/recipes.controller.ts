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
  UseGuards,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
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
  list(@CurrentIdentity() identity: Identity, @Query() query: QueryRecipesDto) {
    return this.recipes.list(identity.userId, query);
  }

  @Get(ID)
  @ApiOperation({ summary: "Get one recipe" })
  @ApiOkResponse({ type: RecipeView })
  @ApiNotFoundResponse()
  get(@CurrentIdentity() identity: Identity, @Param("id") id: string) {
    return this.recipes.get(identity.userId, id);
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
  @ApiOperation({ summary: "Delete a recipe" })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  delete(@CurrentIdentity() identity: Identity, @Param("id") id: string) {
    return this.recipes.delete(identity.userId, id);
  }

  @Post(`${ID}/duplicate`)
  @ApiOperation({ summary: 'Copy a recipe as "<title> (copy)"' })
  @ApiCreatedResponse({ type: RecipeView })
  @ApiNotFoundResponse()
  duplicate(@CurrentIdentity() identity: Identity, @Param("id") id: string) {
    return this.recipes.duplicate(identity.userId, id);
  }
}
