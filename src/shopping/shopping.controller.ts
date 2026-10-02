import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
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
import {
  AddItemDto,
  RemovedCount,
  ShoppingLineView,
  ShoppingListView,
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
const ID =
  ":id([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})";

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
  get(@CurrentIdentity() identity: Identity) {
    return this.shopping.get(identity.userId);
  }

  @Get("plan-candidates")
  @ApiOperation({
    summary:
      "Recipes planned in the chosen days of a week, with planned portions and what was already added",
  })
  @ApiOkResponse({ type: PlanCandidates })
  candidates(
    @CurrentIdentity() identity: Identity,
    @Query() query: PlanCandidatesQueryDto,
  ) {
    return this.planShopping.candidates(identity.userId, query);
  }

  @Post("add-from-plan")
  @HttpCode(200)
  @ApiOperation({
    summary:
      "Add planned recipes (chosen portions) and one-offs (custom items) to the list; marks the entries as added",
  })
  @ApiOkResponse({ type: AddFromPlanResult })
  @ApiNotFoundResponse({ description: "An entry is not the caller's" })
  @ApiBadRequestResponse({ description: "Portions don't match the recipes" })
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
  addItem(@CurrentIdentity() identity: Identity, @Body() dto: AddItemDto) {
    return this.shopping.addItem(identity.userId, dto);
  }

  @Patch(`lines/${ID}`)
  @ApiOperation({ summary: "Tick or untick a line, or edit an own item" })
  @ApiOkResponse({ type: ShoppingLineView })
  @ApiNotFoundResponse()
  updateLine(
    @CurrentIdentity() identity: Identity,
    @Param("id") id: string,
    @Body() dto: UpdateLineDto,
  ) {
    return this.shopping.updateLine(identity.userId, id, dto);
  }

  @Delete(`lines/${ID}`)
  @HttpCode(204)
  @ApiOperation({ summary: "Remove a line" })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  deleteLine(@CurrentIdentity() identity: Identity, @Param("id") id: string) {
    return this.shopping.deleteLine(identity.userId, id);
  }

  @Post("remove-ticked")
  @HttpCode(200)
  @ApiOperation({ summary: "Remove all ticked lines" })
  @ApiOkResponse({ type: RemovedCount })
  removeTicked(@CurrentIdentity() identity: Identity) {
    return this.shopping.removeTicked(identity.userId);
  }

  @Delete("lines")
  @ApiOperation({ summary: "Clear the whole list" })
  @ApiOkResponse({ type: RemovedCount })
  clear(@CurrentIdentity() identity: Identity) {
    return this.shopping.clear(identity.userId);
  }
}
