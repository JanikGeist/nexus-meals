import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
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
  ApiTags,
} from "@nestjs/swagger";
import {
  CurrentIdentity,
  ForwardedIdentityGuard,
  type Identity,
} from "@janikgeist/nexus-authz";
import {
  CreateSlotDto,
  ReorderSlotsDto,
  UpdateSlotDto,
} from "./dto/save-slot.dto";
import { SlotList, SlotView } from "./dto/slot-response.dto";
import { SlotsService } from "./slots.service";

// Slot ids are UUIDs; anything else is a 404 rather than a database lookup.
const ID =
  ":id([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})";

@ApiTags("settings")
@Controller("settings/slots")
@UseGuards(ForwardedIdentityGuard)
export class SlotsController {
  constructor(private readonly slots: SlotsService) {}

  @Get()
  @ApiOperation({
    summary: "The caller's meals (slot templates) with the day's kcal target",
  })
  @ApiOkResponse({ type: SlotList })
  list(@CurrentIdentity() identity: Identity) {
    return this.slots.list(identity.userId);
  }

  @Post()
  @ApiOperation({ summary: "Add a meal at the end" })
  @ApiCreatedResponse({ type: SlotView })
  @ApiBadRequestResponse({
    description:
      "Invalid body, or 8 meals exist already (problem type slot-limit)",
  })
  @ApiConflictResponse({ description: "A meal with that name exists" })
  create(@CurrentIdentity() identity: Identity, @Body() dto: CreateSlotDto) {
    return this.slots.create(identity.userId, dto);
  }

  @Put("order")
  @ApiOperation({ summary: "Reorder the meals" })
  @ApiOkResponse({ type: SlotList })
  @ApiBadRequestResponse({
    description: "ids is not exactly the caller's meals",
  })
  reorder(@CurrentIdentity() identity: Identity, @Body() dto: ReorderSlotsDto) {
    return this.slots.reorder(identity.userId, dto);
  }

  @Patch(ID)
  @ApiOperation({ summary: "Rename a meal or change its kcal target" })
  @ApiOkResponse({ type: SlotView })
  @ApiNotFoundResponse()
  @ApiConflictResponse({ description: "A meal with that name exists" })
  update(
    @CurrentIdentity() identity: Identity,
    @Param("id") id: string,
    @Body() dto: UpdateSlotDto,
  ) {
    return this.slots.update(identity.userId, id, dto);
  }

  @Delete(ID)
  @HttpCode(204)
  @ApiOperation({
    summary: "Delete a meal; weeks that were already planned keep it",
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  delete(@CurrentIdentity() identity: Identity, @Param("id") id: string) {
    return this.slots.delete(identity.userId, id);
  }
}
