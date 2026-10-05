import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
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
import {
  CreatePrivateIngredientDto,
  ReplaceIngredientDto,
  SearchIngredientsDto,
  UpdatePrivateIngredientDto,
} from "./dto/ingredient.dto";
import {
  IngredientHit,
  IngredientUsage,
  PrivateIngredientView,
  RemovedFromRecipes,
  UpdatedRecipes,
} from "./dto/ingredient-response.dto";
import { IngredientsService } from "./ingredients.service";

// Ingredient ids are UUIDs; `mine` and anything else is never captured as one.
export const ID =
  ":id([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})";

@ApiTags("ingredients")
@Controller("ingredients")
@UseGuards(ForwardedIdentityGuard)
export class IngredientsController {
  constructor(private readonly ingredients: IngredientsService) {}

  @Get()
  @ApiOperation({
    summary: "Search global and own private ingredients (global first)",
  })
  @ApiOkResponse({ type: [IngredientHit] })
  @McpTool({
    name: "ingredients",
    description:
      "Searches the ingredient catalog (global ingredients first, then the user's own) by name in any language, e.g. q=onion. " +
      "Returns at most limit hits (default 20, max 50) with id and default unit; use the id as ingredientId when adding to the shopping list.",
  })
  search(
    @CurrentIdentity() identity: Identity,
    @Query() query: SearchIngredientsDto,
  ) {
    return this.ingredients.search(identity.userId, query);
  }

  @Post()
  @ApiOperation({ summary: "Create a private ingredient" })
  @ApiCreatedResponse({ type: PrivateIngredientView })
  @ApiConflictResponse({
    description: "You already have an ingredient with that name",
  })
  @McpTool({
    name: "ingredient_create",
    description:
      "Creates a private ingredient for the user, for recipe lines and the shopping list. Only when meals.ingredients finds nothing that fits " +
      "(search in the user's language and in English first). Answers 409 if the user already has one with that name: then search again and use it.",
    scope: "meals:write",
  })
  create(
    @CurrentIdentity() identity: Identity,
    @Body() dto: CreatePrivateIngredientDto,
  ) {
    return this.ingredients.createPrivate(identity.userId, dto);
  }

  @Get("mine")
  @ApiOperation({
    summary: "Own private ingredients with the number of recipes using each",
  })
  @ApiOkResponse({ type: [PrivateIngredientView] })
  mine(@CurrentIdentity() identity: Identity) {
    return this.ingredients.listMine(identity.userId);
  }

  @Patch(ID)
  @ApiOperation({
    summary: "Rename an own private ingredient or change its default unit",
  })
  @ApiOkResponse({ type: PrivateIngredientView })
  @ApiNotFoundResponse({ description: "Not one of your private ingredients" })
  @ApiConflictResponse({
    description: "You already have an ingredient with that name",
  })
  update(
    @CurrentIdentity() identity: Identity,
    @Param("id") id: string,
    @Body() dto: UpdatePrivateIngredientDto,
  ) {
    return this.ingredients.updatePrivate(identity.userId, id, dto);
  }

  @Get(`${ID}/usage`)
  @ApiOperation({ summary: "Own recipes that use an own private ingredient" })
  @ApiOkResponse({ type: [IngredientUsage] })
  @ApiNotFoundResponse({ description: "Not one of your private ingredients" })
  usage(@CurrentIdentity() identity: Identity, @Param("id") id: string) {
    return this.ingredients.usage(identity.userId, id);
  }

  @Delete(ID)
  @ApiOperation({
    summary: "Delete an own private ingredient; its recipe lines go with it",
  })
  @ApiOkResponse({ type: RemovedFromRecipes })
  @ApiNotFoundResponse({ description: "Not one of your private ingredients" })
  delete(@CurrentIdentity() identity: Identity, @Param("id") id: string) {
    return this.ingredients.deletePrivate(identity.userId, id);
  }

  @Post(`${ID}/replace`)
  @ApiOperation({
    summary:
      "Replace an own private ingredient with a global one in all recipes",
  })
  @ApiCreatedResponse({ type: UpdatedRecipes })
  @ApiBadRequestResponse({
    description: "The target is not a global ingredient",
  })
  @ApiNotFoundResponse({ description: "Not one of your private ingredients" })
  replace(
    @CurrentIdentity() identity: Identity,
    @Param("id") id: string,
    @Body() dto: ReplaceIngredientDto,
  ) {
    return this.ingredients.replaceWithGlobal(
      identity.userId,
      id,
      dto.globalIngredientId,
    );
  }
}
