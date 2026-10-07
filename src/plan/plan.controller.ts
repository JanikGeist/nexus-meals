import {
  applyDecorators,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from "@nestjs/swagger";
import {
  CurrentIdentity,
  ForwardedIdentityGuard,
  type Identity,
} from "@janikgeist/nexus-authz";
import { McpTool } from "@janikgeist/nexus-authz/mcp";
import { CreateSlotDto, UpdateSlotDto } from "../settings/dto/save-slot.dto";
import {
  ClearEntriesQueryDto,
  CreateEntryDto,
  DeleteWeekSlotQueryDto,
  ReorderWeekSlotsDto,
  UpdateEntryDto,
} from "./dto/plan.dto";
import {
  ClearResult,
  PlanEntryView,
  WeekSlotView,
  WeekView,
} from "./dto/week-response.dto";
import { SuggestionList, SuggestionsQueryDto } from "./dto/suggestions.dto";
import { EntriesService } from "./entries.service";
import { SuggestionsService } from "./suggestions.service";
import { WeeksService } from "./weeks.service";

const UUID =
  "([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})";
const WEEK = "weeks/:isoYear(\\d{4})/:isoWeek(\\d{1,2})";

/** The week's path parameters with the shape the route enforces (MCP tools build the path from model input). */
const WeekParams = () =>
  applyDecorators(
    ApiParam({
      name: "isoYear",
      schema: { type: "string", pattern: "^\\d{4}$" },
    }),
    ApiParam({
      name: "isoWeek",
      schema: { type: "string", pattern: "^\\d{1,2}$" },
    }),
  );

@ApiTags("plan")
@Controller("plan")
@UseGuards(ForwardedIdentityGuard)
export class PlanController {
  constructor(
    private readonly weeks: WeeksService,
    private readonly entries: EntriesService,
    private readonly suggestions: SuggestionsService,
  ) {}

  @Get(WEEK)
  @ApiOperation({
    summary:
      "A week with its meals, entries and totals; an unedited week shows the templates",
  })
  @ApiOkResponse({ type: WeekView })
  @ApiBadRequestResponse({ description: "Not an ISO week" })
  @WeekParams()
  @McpTool({
    name: "week",
    description:
      "The user's meal plan for an ISO week (isoYear e.g. 2026, isoWeek 1-53; days are Europe/Berlin, Monday first): " +
      "the meals (slots) with their kcal targets, the planned entries per day (recipe with portions, or a one-off item) and kcal totals per day. " +
      "If materialized is false the slots are still templates without ids; call meals.plan_open_week before planning into that week.",
  })
  get(
    @CurrentIdentity() identity: Identity,
    @Param("isoYear", ParseIntPipe) isoYear: number,
    @Param("isoWeek", ParseIntPipe) isoWeek: number,
  ) {
    return this.weeks.get(identity.userId, isoYear, isoWeek);
  }

  @Put(WEEK)
  @ApiOperation({
    summary: "Give the week its own copy of the meals (idempotent)",
  })
  @ApiOkResponse({ type: WeekView })
  @ApiConflictResponse({
    description: "No meals set up (problem type no-slots)",
  })
  @WeekParams()
  @McpTool({
    name: "plan_open_week",
    description:
      "Prepares an ISO week for planning by giving it its own copy of the user's meals (nothing changes if it already has them). " +
      "Returns the week like meals.week, now with slot ids for meals.plan_add.",
    scope: "meals:write",
    destructiveHint: false,
    idempotentHint: true,
  })
  materialize(
    @CurrentIdentity() identity: Identity,
    @Param("isoYear", ParseIntPipe) isoYear: number,
    @Param("isoWeek", ParseIntPipe) isoWeek: number,
  ) {
    return this.weeks.materialize(identity.userId, isoYear, isoWeek);
  }

  @Get(`${WEEK}/suggestions`)
  @ApiOperation({
    summary:
      "Recipes ranked by how well 1-3 portions fit what a meal on a day can still take",
  })
  @ApiOkResponse({ type: SuggestionList })
  @ApiBadRequestResponse({
    description: "Bad day, or no meal at that position",
  })
  suggest(
    @CurrentIdentity() identity: Identity,
    @Param("isoYear", ParseIntPipe) isoYear: number,
    @Param("isoWeek", ParseIntPipe) isoWeek: number,
    @Query() query: SuggestionsQueryDto,
  ) {
    return this.suggestions.suggest(identity.userId, isoYear, isoWeek, query);
  }

  @Post(`${WEEK}/slots`)
  @ApiOperation({ summary: "Add a meal to this week only" })
  @ApiCreatedResponse({ type: WeekSlotView })
  @ApiBadRequestResponse({
    description: "8 meals exist (problem type slot-limit)",
  })
  @ApiConflictResponse({
    description: "Duplicate name, or no meals set up (problem type no-slots)",
  })
  addSlot(
    @CurrentIdentity() identity: Identity,
    @Param("isoYear", ParseIntPipe) isoYear: number,
    @Param("isoWeek", ParseIntPipe) isoWeek: number,
    @Body() dto: CreateSlotDto,
  ) {
    return this.weeks.addSlot(identity.userId, isoYear, isoWeek, dto);
  }

  @Put(`${WEEK}/slots/order`)
  @ApiOperation({ summary: "Reorder this week's meals" })
  @ApiOkResponse({ type: WeekView })
  @ApiNotFoundResponse({ description: "The week has no own meals yet" })
  reorderSlots(
    @CurrentIdentity() identity: Identity,
    @Param("isoYear", ParseIntPipe) isoYear: number,
    @Param("isoWeek", ParseIntPipe) isoWeek: number,
    @Body() dto: ReorderWeekSlotsDto,
  ) {
    return this.weeks.reorderSlots(identity.userId, isoYear, isoWeek, dto.ids);
  }

  @Delete(`${WEEK}/entries`)
  @ApiOperation({
    summary: "Clear a day (?day=1..7) or the whole week; meals stay",
  })
  @ApiOkResponse({ type: ClearResult })
  clear(
    @CurrentIdentity() identity: Identity,
    @Param("isoYear", ParseIntPipe) isoYear: number,
    @Param("isoWeek", ParseIntPipe) isoWeek: number,
    @Query() query: ClearEntriesQueryDto,
  ) {
    return this.weeks.clear(identity.userId, isoYear, isoWeek, query.day);
  }

  @Patch(`week-slots/:id${UUID}`)
  @ApiOperation({ summary: "Rename a week's meal or change its target" })
  @ApiOkResponse({ type: WeekSlotView })
  @ApiNotFoundResponse()
  updateSlot(
    @CurrentIdentity() identity: Identity,
    @Param("id") id: string,
    @Body() dto: UpdateSlotDto,
  ) {
    return this.weeks.updateSlot(identity.userId, id, dto);
  }

  @Delete(`week-slots/:id${UUID}`)
  @HttpCode(204)
  @ApiOperation({
    summary: "Remove a meal from its week (?force=true also deletes entries)",
  })
  @ApiNoContentResponse()
  @ApiConflictResponse({
    description: "Has entries (problem type slot-has-entries, with `entries`)",
  })
  @ApiNotFoundResponse()
  deleteSlot(
    @CurrentIdentity() identity: Identity,
    @Param("id") id: string,
    @Query() query: DeleteWeekSlotQueryDto,
  ) {
    return this.weeks.deleteSlot(identity.userId, id, query.force ?? false);
  }

  @Post("entries")
  @ApiOperation({ summary: "Plan a recipe or a one-off item" })
  @ApiCreatedResponse({ type: PlanEntryView })
  @ApiNotFoundResponse({ description: "Slot or recipe not found" })
  @McpTool({
    name: "plan_add",
    description:
      "Plans something into a meal of a day: weekSlotId is a slot id from meals.week (of an opened week), day is 1 = Monday … 7 = Sunday. " +
      "Either a recipe (recipeId from meals.recipes, portions as whole number) or a one-off item (oneOffName and its total oneOffKcal).",
    scope: "meals:write",
  })
  createEntry(
    @CurrentIdentity() identity: Identity,
    @Body() dto: CreateEntryDto,
  ) {
    return this.entries.create(identity.userId, dto);
  }

  @Patch(`entries/:id${UUID}`)
  @ApiOperation({ summary: "Change portions / name / kcal, or move an entry" })
  @ApiOkResponse({ type: PlanEntryView })
  @ApiNotFoundResponse()
  updateEntry(
    @CurrentIdentity() identity: Identity,
    @Param("id") id: string,
    @Body() dto: UpdateEntryDto,
  ) {
    return this.entries.update(identity.userId, id, dto);
  }

  @Delete(`entries/:id${UUID}`)
  @HttpCode(204)
  @ApiOperation({ summary: "Remove an entry" })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  deleteEntry(@CurrentIdentity() identity: Identity, @Param("id") id: string) {
    return this.entries.delete(identity.userId, id);
  }
}
