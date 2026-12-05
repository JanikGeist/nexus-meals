import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { UuidParam } from "@nexusofconstructs/http";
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
import { resolveWeek } from "../plan/week-selector";
import { McpTool } from "@nexusofconstructs/authz/mcp";
import {
  AddItemDto,
  RemovedCount,
  RemoveTickedDto,
  ShoppingLineView,
  ShoppingListView,
  TickedLinesView,
  UpdateLineDto,
} from "./dto/shopping.dto";
import {
  AddFromPlanDto,
  AddFromPlanResult,
  PlanCandidates,
  PlanCandidatesQueryDto,
} from "./dto/plan-shopping.dto";
import { PlanShoppingService } from "./plan-shopping.service";
import { ShoppingService } from "./shopping.service";

// Line ids are UUIDs; anything else is a 404 rather than a database lookup.
const ID = ":id";

@ApiTags("shopping")
@Controller("shopping")
@UseGuards(ForwardedIdentityGuard)
export class ShoppingController {
  constructor(
    private readonly shopping: ShoppingService,
    private readonly planShopping: PlanShoppingService,
  ) {}

  @Get()
  @ApiOperation({ summary: "The caller's shopping list" })
  @ApiOkResponse({ type: ShoppingListView })
  @McpTool({
    name: "shopping_list",
    description:
      "The user's shopping list: each line with its id, ingredient or free text, total amount and unit, ticked state and where it came from (plan or own item).",
  })
  get(@CurrentIdentity() identity: Identity) {
    return this.shopping.get(identity.userId);
  }

  @Get("ticked")
  @ApiOperation({
    summary:
      "How many lines are ticked, with their names (what removing them would remove)",
  })
  @ApiOkResponse({ type: TickedLinesView })
  @McpTool({
    name: "shopping_ticked",
    description:
      "The ticked lines of the user's shopping list: how many (count) and their names (summary). Pass its count as expectedCount to meals_shopping_remove_ticked, which removes them; read-only.",
  })
  ticked(@CurrentIdentity() identity: Identity) {
    return this.shopping.ticked(identity.userId);
  }

  @Get("plan-candidates")
  @ApiOperation({
    summary:
      "Recipes and one-offs planned in the chosen days of a week, with planned portions",
  })
  @ApiOkResponse({ type: PlanCandidates })
  @ApiBadRequestResponse({
    description: "Both or neither of date and isoYear + isoWeek, or bad days",
  })
  @McpTool({
    name: "shopping_plan_candidates",
    description:
      "What the meal plan needs from the shop for some days of one week: the recipes planned there with plannedPortions (and their entryIds) and the one-off items. " +
      "Pass the week as date (any day inside it as YYYY-MM-DD, e.g. today's date from nexus_whoami) or isoYear and isoWeek, never both, and days " +
      '(comma-separated, 1 = Monday … 7 = Sunday, e.g. "1,2,3,4,5,6,7" for the whole week). Read-only: it adds nothing. ' +
      "Put them on the list with meals_shopping_add_from_plan.",
  })
  candidates(
    @CurrentIdentity() identity: Identity,
    @Query() query: PlanCandidatesQueryDto,
  ) {
    return this.planShopping.candidates(identity.userId, {
      ...resolveWeek(query),
      days: query.days,
    });
  }

  @Post("add-from-plan")
  @HttpCode(200)
  @ApiOperation({
    summary:
      "Add planned recipes (chosen portions) and one-offs (custom items) to the list",
  })
  @ApiOkResponse({ type: AddFromPlanResult })
  @ApiNotFoundResponse({ description: "An entry is not the caller's" })
  @ApiBadRequestResponse({ description: "Portions don't match the recipes" })
  @McpTool({
    name: "shopping_add_from_plan",
    description:
      "Puts planned meals on the user's shopping list: entryIds and portions as read from meals_shopping_plan_candidates " +
      "(every recipe among the entries needs one portions item with the number of portions to buy for; a one-off becomes a free-text line). " +
      "It adds to what is already on the list (amounts of the same ingredient are summed into the oldest unticked line) and remembers nothing, " +
      "so calling it twice for the same days adds everything twice: read meals_shopping_list first and do not repeat what is already there. " +
      "Returns how many lines were added and how many amounts were merged into existing lines.",
    scope: "meals:write",
    destructiveHint: false,
    idempotentHint: false,
  })
  addFromPlan(
    @CurrentIdentity() identity: Identity,
    @Body() dto: AddFromPlanDto,
  ) {
    return this.planShopping.addFromPlan(identity.userId, dto);
  }

  @Post("items")
  @ApiOperation({
    summary: "Add an own item: an ingredient (merges) or free text",
  })
  @ApiCreatedResponse({ type: ShoppingLineView })
  @ApiBadRequestResponse({ description: "Invalid body or ingredient" })
  @McpTool({
    name: "shopping_add",
    description:
      "Adds groceries to the user's shopping list (not tasks or reminders: use todos_create for those). Pass exactly one of ingredientId and text. " +
      "ingredientId (from meals_ingredients) with an optional amount and unit code (meals_units), e.g. 2 PIECE onions: it is added to the oldest unticked line " +
      "of that ingredient with a matching unit (G and KG add up, ML and L add up, any other unit only to the same unit; a line without an amount takes the amount), " +
      "otherwise a new line appears; a ticked line is never changed. An amount needs a unit. " +
      'text (e.g. "kitchen roll") always becomes its own line, with no amount; adding the same text again makes another line.',
    scope: "meals:write",
  })
  addItem(@CurrentIdentity() identity: Identity, @Body() dto: AddItemDto) {
    return this.shopping.addItem(identity.userId, dto);
  }

  @Get(`lines/${ID}`)
  @ApiOperation({ summary: "One line of the list" })
  @ApiOkResponse({ type: ShoppingLineView })
  @ApiNotFoundResponse()
  @ApiParam({ name: "id", format: "uuid" })
  @McpTool({
    name: "shopping_line",
    description:
      "One line of the user's shopping list (id from meals_shopping_list): ingredient or text as name, amount (quantity) and unit code, ticked state and where it came from. What the approval page of meals_shopping_remove shows.",
  })
  getLine(@CurrentIdentity() identity: Identity, @UuidParam("id") id: string) {
    return this.shopping.getLine(identity.userId, id);
  }

  @Patch(`lines/${ID}`)
  @ApiOperation({ summary: "Tick or untick a line, or edit an own item" })
  @ApiOkResponse({ type: ShoppingLineView })
  @ApiNotFoundResponse()
  @ApiParam({ name: "id", format: "uuid" })
  @McpTool({
    name: "shopping_update",
    description:
      "Changes a line of the shopping list (id from meals_shopping_list): ticked true/false ticks or unticks any line. " +
      "amount and unit (with a unit code from meals_units, or null to clear) only work on an ingredient line that consists of own items only, not on a line with amounts from the meal plan and not on free text; " +
      "the line is re-added, so it can merge into another unticked line of that ingredient and the returned id may differ. " +
      "text changes a free-text line only.",
    scope: "meals:write",
    destructiveHint: true,
    idempotentHint: true,
  })
  updateLine(
    @CurrentIdentity() identity: Identity,
    @UuidParam("id") id: string,
    @Body() dto: UpdateLineDto,
  ) {
    return this.shopping.updateLine(identity.userId, id, dto);
  }

  @Delete(`lines/${ID}`)
  @HttpCode(204)
  @ApiOperation({ summary: "Remove a line" })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  @ApiParam({ name: "id", format: "uuid" })
  @McpTool({
    name: "shopping_remove",
    description:
      "Removes one line from the user's shopping list (id from meals_shopping_list), e.g. kitchen roll; the recipe or plan it came from stays. " +
      "The user approves every removal on an approval page first, which shows the line; if the result says approval is needed, tell them and call this " +
      "again with the same id once they approved. To remove everything ticked use meals_shopping_remove_ticked.",
    scope: "meals:write",
    sensitive: true,
    preview: {
      path: "/api/meals/shopping/lines/{id}",
      title: "name",
      details: ["quantity", "unit", "ticked"],
    },
    destructiveHint: true,
    idempotentHint: true,
  })
  deleteLine(
    @CurrentIdentity() identity: Identity,
    @UuidParam("id") id: string,
  ) {
    return this.shopping.deleteLine(identity.userId, id);
  }

  @Post("remove-ticked")
  @HttpCode(200)
  @ApiOperation({ summary: "Remove all ticked lines" })
  @ApiOkResponse({ type: RemovedCount })
  removeTicked(@CurrentIdentity() identity: Identity) {
    return this.shopping.removeTicked(identity.userId);
  }

  // The AI connector's own route: the approval covers the count in the body.
  @Post("ticked/remove")
  @HttpCode(200)
  @ApiOperation({
    summary: "Remove the ticked lines if there are exactly expectedCount",
  })
  @ApiOkResponse({ type: RemovedCount })
  @ApiBadRequestResponse({ description: "expectedCount is not an integer" })
  @ApiConflictResponse({
    description:
      "The number of ticked lines differs from expectedCount (problem type ticked-lines-changed); nothing is removed",
  })
  @McpTool({
    name: "shopping_remove_ticked",
    description:
      "Removes the ticked lines from the user's shopping list; unticked lines stay. Read meals_shopping_ticked first and pass its count as expectedCount; " +
      "fails with 409 and removes nothing if the ticked lines changed since. " +
      "The user approves it on an approval page first, which names the ticked lines; if the result says approval is needed, tell them and call this " +
      "again once they approved. Returns how many lines were removed.",
    scope: "meals:write",
    sensitive: true,
    preview: {
      path: "/api/meals/shopping/ticked",
      title: "title",
      details: ["summary"],
      consequence: {
        path: "/api/meals/shopping/ticked",
        count: "count",
        text: "{count} ticked lines are removed",
      },
    },
    destructiveHint: true,
    idempotentHint: true,
  })
  removeTickedExpecting(
    @CurrentIdentity() identity: Identity,
    @Body() dto: RemoveTickedDto,
  ) {
    return this.shopping.removeTickedExpecting(
      identity.userId,
      dto.expectedCount,
    );
  }

  @Delete("lines")
  @ApiOperation({ summary: "Clear the whole list" })
  @ApiOkResponse({ type: RemovedCount })
  clear(@CurrentIdentity() identity: Identity) {
    return this.shopping.clear(identity.userId);
  }
}
