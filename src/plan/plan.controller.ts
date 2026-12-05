import {
  applyDecorators,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from "@nestjs/common";
import { UuidParam } from "@nexusofconstructs/http";
import { WeekPartParam } from "./week-part.param";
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
} from "@nexusofconstructs/authz";
import { McpTool } from "@nexusofconstructs/authz/mcp";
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
  DayView,
  PlanEntryDetailView,
  PlanEntryView,
  WeekSlotView,
  WeekView,
} from "./dto/week-response.dto";
import { WeekBodyDto, WeekQueryDto } from "./dto/week-selector.dto";
import { resolveWeek } from "./week-selector";
import {
  SuggestionList,
  SuggestionsQueryDto,
  WeekSuggestionsQueryDto,
} from "./dto/suggestions.dto";
import { EntriesService } from "./entries.service";
import { SuggestionsService } from "./suggestions.service";
import { WeeksService } from "./weeks.service";

// Express 5 (NestJS 11) takes no inline patterns: the week's parts are checked
// by WeekPartParam (a malformed path is a 404, as before; a week that doesn't
// exist is a 400 from isValidIsoWeek), ids by UuidParam.
const WEEK = "weeks/:isoYear/:isoWeek";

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

/** The calendar-day path parameter of the AI-only day routes. */
const DateParam = () =>
  ApiParam({
    name: "date",
    schema: {
      type: "string",
      format: "date",
      description:
        "A calendar day as YYYY-MM-DD (Europe/Berlin), e.g. today's date from nexus_whoami.",
    },
  });

@ApiTags("plan")
@Controller("plan")
@UseGuards(ForwardedIdentityGuard)
export class PlanController {
  constructor(
    private readonly weeks: WeeksService,
    private readonly entries: EntriesService,
    private readonly suggestions: SuggestionsService,
  ) {}

  @Get("week")
  @ApiOperation({
    summary:
      "A week picked by a day inside it (date) or by isoYear + isoWeek; the AI connector's `week`",
  })
  @ApiOkResponse({ type: WeekView })
  @ApiBadRequestResponse({
    description: "Both or neither of date and isoYear + isoWeek, or not a week",
  })
  @McpTool({
    name: "week",
    description:
      "The user's meal plan for one week. Pass date (any day inside the week as YYYY-MM-DD, e.g. today's date from nexus_whoami) " +
      "or isoYear (e.g. 2026) and isoWeek (1-53), never both. Weeks run Monday to Sunday in Europe/Berlin. " +
      "Returns from and to (the week's Monday and Sunday), the meals (slots) with their kcal targets, the planned entries per day " +
      "(day 1 = Monday … 7 = Sunday; a recipe with portions, or a one-off item) and kcal totals per day. " +
      "If materialized is false the slots are still templates without ids; call meals_plan_open_week before planning into that week.",
  })
  getWeek(@CurrentIdentity() identity: Identity, @Query() query: WeekQueryDto) {
    const { isoYear, isoWeek } = resolveWeek(query);
    return this.weeks.get(identity.userId, isoYear, isoWeek);
  }

  @Post("week/open")
  @HttpCode(200)
  @ApiOperation({
    summary:
      "Give a week (picked by date or isoYear + isoWeek) its own copy of the meals (idempotent); the AI connector's `plan_open_week`",
  })
  @ApiOkResponse({ type: WeekView })
  @ApiBadRequestResponse({
    description: "Both or neither of date and isoYear + isoWeek, or not a week",
  })
  @ApiConflictResponse({
    description: "No meals set up (problem type no-slots)",
  })
  @McpTool({
    name: "plan_open_week",
    description:
      "Prepares one week for planning by giving it its own copy of the user's meals (nothing changes if it already has them). " +
      "Pass date (any day inside the week as YYYY-MM-DD, e.g. today's date from nexus_whoami) or isoYear and isoWeek, never both. " +
      "Weeks run Monday to Sunday in Europe/Berlin. Returns the week like meals_week, now with slot ids for meals_plan_add.",
    scope: "meals:write",
    destructiveHint: false,
    idempotentHint: true,
  })
  openWeek(@CurrentIdentity() identity: Identity, @Body() dto: WeekBodyDto) {
    const { isoYear, isoWeek } = resolveWeek(dto);
    return this.weeks.materialize(identity.userId, isoYear, isoWeek);
  }

  @Get("week/suggestions")
  @ApiOperation({
    summary:
      "Recipes that fit what a meal on a day can still take; a week picked by date or isoYear + isoWeek, the AI connector's `plan_suggestions`",
  })
  @ApiOkResponse({ type: SuggestionList })
  @ApiBadRequestResponse({
    description:
      "Both or neither of date and isoYear + isoWeek, bad day, or no meal at that position",
  })
  @McpTool({
    name: "plan_suggestions",
    description:
      "Recipes of the user ranked by how well 1-3 whole portions fit one meal of one day. Pass the week as date (any day inside it as YYYY-MM-DD, e.g. today's date from nexus_whoami) " +
      "or isoYear and isoWeek, never both; day (1 = Monday … 7 = Sunday); slotPosition = the meal's 0-based place in the meals list of meals_week (0 = the first meal). " +
      "targetKcal is what that meal can take: the kcal budget left on that day (the day's meal targets minus what is already planned that day), " +
      'minus the targets of the day\'s other still-empty meals; this is the answer to "what fits my remaining kcal". ' +
      "Each suggestion has recipeId, portions, kcal, deviation from the target and inBand (within 90-110% of it; those rank first), and plannedThisWeek, " +
      "how often the recipe is already planned that week. q narrows to recipes whose title contains it. At most 10 suggestions; " +
      "plan one with meals_plan_add (the week must be opened with meals_plan_open_week).",
  })
  suggestWeek(
    @CurrentIdentity() identity: Identity,
    @Query() query: WeekSuggestionsQueryDto,
  ) {
    const { isoYear, isoWeek } = resolveWeek(query);
    return this.suggestions.suggest(identity.userId, isoYear, isoWeek, query);
  }

  @Get(WEEK)
  @ApiOperation({
    summary:
      "A week with its meals, entries and totals; an unedited week shows the templates",
  })
  @ApiOkResponse({ type: WeekView })
  @ApiBadRequestResponse({ description: "Not an ISO week" })
  @WeekParams()
  get(
    @CurrentIdentity() identity: Identity,
    @WeekPartParam("isoYear", /^\d{4}$/) isoYear: number,
    @WeekPartParam("isoWeek", /^\d{1,2}$/) isoWeek: number,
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
  materialize(
    @CurrentIdentity() identity: Identity,
    @WeekPartParam("isoYear", /^\d{4}$/) isoYear: number,
    @WeekPartParam("isoWeek", /^\d{1,2}$/) isoWeek: number,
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
    @WeekPartParam("isoYear", /^\d{4}$/) isoYear: number,
    @WeekPartParam("isoWeek", /^\d{1,2}$/) isoWeek: number,
    @Query() query: SuggestionsQueryDto,
  ) {
    return this.suggestions.suggest(identity.userId, isoYear, isoWeek, query);
  }

  @Get("days/:date")
  @ApiOperation({
    summary:
      "What is planned on one calendar day; the AI connector's `plan_day`, read by the approval page of clearing it",
  })
  @ApiOkResponse({ type: DayView })
  @ApiBadRequestResponse({ description: "Not a real day" })
  @DateParam()
  @McpTool({
    name: "plan_day",
    description:
      "What is planned on one calendar day (date as YYYY-MM-DD, e.g. from nexus_whoami): its entries with ids, meal name, recipe or one-off name, portions and kcal, " +
      "the total kcal and a one-line summary. Use it to find the entry to change with meals_plan_update or meals_plan_remove, or to see what meals_plan_clear would remove.",
  })
  day(@CurrentIdentity() identity: Identity, @Param("date") date: string) {
    return this.weeks.day(identity.userId, date);
  }

  @Delete("days/:date/entries")
  @ApiOperation({
    summary:
      "Clear one calendar day (its meals stay); the AI connector's `plan_clear`",
  })
  @ApiOkResponse({ type: ClearResult })
  @ApiBadRequestResponse({ description: "Not a real day" })
  @DateParam()
  @McpTool({
    name: "plan_clear",
    description:
      'Removes everything planned on one calendar day (date as YYYY-MM-DD, e.g. "clear Sunday" = that Sunday\'s date; see meals_plan_day for what is planned). The meals themselves stay, ' +
      "and recipes are not deleted. The user approves every clearing on an approval page first, which lists what is planned that day; " +
      "if the result says approval is needed, tell them and call this again with the same date once they approved. Returns how many entries were removed.",
    scope: "meals:write",
    sensitive: true,
    preview: {
      path: "/api/meals/plan/days/{date}",
      title: "title",
      details: ["summary", "kcal"],
      consequence: {
        path: "/api/meals/plan/days/{date}",
        count: "entryCount",
        text: "{count} planned entries are removed",
      },
    },
    destructiveHint: true,
    idempotentHint: true,
  })
  clearDay(@CurrentIdentity() identity: Identity, @Param("date") date: string) {
    return this.weeks.clearDay(identity.userId, date);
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
    @WeekPartParam("isoYear", /^\d{4}$/) isoYear: number,
    @WeekPartParam("isoWeek", /^\d{1,2}$/) isoWeek: number,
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
    @WeekPartParam("isoYear", /^\d{4}$/) isoYear: number,
    @WeekPartParam("isoWeek", /^\d{1,2}$/) isoWeek: number,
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
    @WeekPartParam("isoYear", /^\d{4}$/) isoYear: number,
    @WeekPartParam("isoWeek", /^\d{1,2}$/) isoWeek: number,
    @Query() query: ClearEntriesQueryDto,
  ) {
    return this.weeks.clear(identity.userId, isoYear, isoWeek, query.day);
  }

  @Patch(`week-slots/:id`)
  @ApiOperation({ summary: "Rename a week's meal or change its target" })
  @ApiOkResponse({ type: WeekSlotView })
  @ApiNotFoundResponse()
  updateSlot(
    @CurrentIdentity() identity: Identity,
    @UuidParam("id") id: string,
    @Body() dto: UpdateSlotDto,
  ) {
    return this.weeks.updateSlot(identity.userId, id, dto);
  }

  @Delete(`week-slots/:id`)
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
    @UuidParam("id") id: string,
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
      "Plans something into a meal of a day: weekSlotId is a slot id from meals_week (of a week opened with meals_plan_open_week), day is 1 = Monday … 7 = Sunday. " +
      "Send either recipeId (from meals_recipes) with portions (a whole number), or oneOffName with its total oneOffKcal; never both kinds, " +
      "and a recipe needs portions while a one-off needs both of its fields.",
    scope: "meals:write",
  })
  createEntry(
    @CurrentIdentity() identity: Identity,
    @Body() dto: CreateEntryDto,
  ) {
    return this.entries.create(identity.userId, dto);
  }

  @Get("entries/:id")
  @ApiOperation({
    summary:
      "One entry with its meal and day; the AI connector's `plan_entry`, read by the approval page of removing it",
  })
  @ApiOkResponse({ type: PlanEntryDetailView })
  @ApiNotFoundResponse()
  @ApiParam({ name: "id", format: "uuid" })
  @McpTool({
    name: "plan_entry",
    description:
      "One planned entry (id from meals_week or meals_plan_day): recipe or one-off name, day and date, meal name, portions and kcal.",
  })
  getEntry(@CurrentIdentity() identity: Identity, @UuidParam("id") id: string) {
    return this.entries.get(identity.userId, id);
  }

  @Patch(`entries/:id`)
  @ApiOperation({ summary: "Change portions / name / kcal, or move an entry" })
  @ApiOkResponse({ type: PlanEntryView })
  @ApiNotFoundResponse()
  @ApiParam({ name: "id", format: "uuid" })
  @McpTool({
    name: "plan_update",
    description:
      "Changes or moves one planned entry (id from meals_week or meals_plan_day); only the fields you send change. " +
      "Move it with day (1 = Monday … 7 = Sunday, within the same week) and/or weekSlotId (another meal's slot id from meals_week); " +
      "change portions (whole number) of a recipe entry, or oneOffName and oneOffKcal of a one-off. " +
      "A move to another week is not possible: remove the entry and add it there with meals_plan_add. Returns the entry.",
    scope: "meals:write",
    destructiveHint: true,
    idempotentHint: true,
  })
  updateEntry(
    @CurrentIdentity() identity: Identity,
    @UuidParam("id") id: string,
    @Body() dto: UpdateEntryDto,
  ) {
    return this.entries.update(identity.userId, id, dto);
  }

  @Delete(`entries/:id`)
  @HttpCode(204)
  @ApiOperation({ summary: "Remove an entry" })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  @ApiParam({ name: "id", format: "uuid" })
  @McpTool({
    name: "plan_remove",
    description:
      "Removes one planned entry from the meal plan (id from meals_week or meals_plan_day); the recipe itself stays. " +
      "The user approves every removal on an approval page first; if the result says approval is needed, tell them and call this " +
      "again with the same id once they approved. To remove everything of a day use meals_plan_clear.",
    scope: "meals:write",
    sensitive: true,
    preview: {
      path: "/api/meals/plan/entries/{id}",
      title: "title",
      details: ["weekday", "date", "slotName", "portions", "kcal"],
    },
    destructiveHint: true,
    idempotentHint: true,
  })
  deleteEntry(
    @CurrentIdentity() identity: Identity,
    @UuidParam("id") id: string,
  ) {
    return this.entries.delete(identity.userId, id);
  }
}
