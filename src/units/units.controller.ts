import { Controller, Get, UseGuards } from "@nestjs/common";
import { ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { ForwardedIdentityGuard } from "@janikgeist/nexus-authz";
import { McpTool } from "@janikgeist/nexus-authz/mcp";
import { UNIT_CODES, UNIT_DIMENSION, type Dimension } from "./units";

export class UnitView {
  code!: string;
  /** MASS and VOLUME convert within themselves (G↔KG, ML↔L); null never converts. */
  dimension!: Dimension | null;
}

@ApiTags("units")
@Controller("units")
@UseGuards(ForwardedIdentityGuard)
export class UnitsController {
  @Get()
  @ApiOperation({ summary: "The fixed unit codes" })
  @ApiOkResponse({ type: [UnitView] })
  @McpTool({
    name: "units",
    description:
      "The fixed unit codes amounts use (G, KG, ML, L, TSP, TBSP, PIECE, …) and which of them convert into each other.",
  })
  list(): UnitView[] {
    return UNIT_CODES.map((code) => ({
      code,
      dimension: UNIT_DIMENSION[code]?.dimension ?? null,
    }));
  }
}
