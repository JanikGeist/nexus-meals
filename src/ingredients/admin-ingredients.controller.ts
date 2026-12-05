import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import { AdminGuard } from "@nexusofconstructs/authz";
import { AdminIngredientsService } from "./admin-ingredients.service";
import {
  AdminCreateIngredientDto,
  AdminListIngredientsDto,
  AdminUpdateIngredientDto,
} from "./dto/ingredient.dto";
import {
  AdminIngredientPage,
  AdminIngredientView,
} from "./dto/ingredient-response.dto";
import { ID } from "./ingredients.controller";

@ApiTags("admin")
@ApiForbiddenResponse({ description: "ROLE_ADMIN required" })
@Controller("admin/ingredients")
@UseGuards(AdminGuard)
export class AdminIngredientsController {
  constructor(private readonly admin: AdminIngredientsService) {}

  @Get()
  @ApiOperation({
    summary: "List the global catalog with BLS source and usage",
  })
  @ApiOkResponse({ type: AdminIngredientPage })
  list(@Query() query: AdminListIngredientsDto) {
    return this.admin.list(query);
  }

  @Post()
  @ApiOperation({ summary: "Add a global ingredient (no BLS code)" })
  @ApiCreatedResponse({ type: AdminIngredientView })
  @ApiConflictResponse({
    description: "A global ingredient already has that name in that language",
  })
  create(@Body() dto: AdminCreateIngredientDto) {
    return this.admin.create(dto);
  }

  @Patch(ID)
  @ApiOperation({ summary: "Edit a global ingredient's names or default unit" })
  @ApiOkResponse({ type: AdminIngredientView })
  @ApiNotFoundResponse({ description: "No global ingredient with that id" })
  @ApiConflictResponse({
    description: "A global ingredient already has that name in that language",
  })
  update(@Param("id") id: string, @Body() dto: AdminUpdateIngredientDto) {
    return this.admin.update(id, dto);
  }
}
