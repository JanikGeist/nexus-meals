import { Module } from "@nestjs/common";
import { UnitsController } from "../units/units.controller";
import { AdminIngredientsController } from "./admin-ingredients.controller";
import { AdminIngredientsService } from "./admin-ingredients.service";
import { IngredientsController } from "./ingredients.controller";
import { IngredientsService } from "./ingredients.service";

@Module({
  controllers: [
    IngredientsController,
    AdminIngredientsController,
    UnitsController,
  ],
  providers: [IngredientsService, AdminIngredientsService],
  exports: [IngredientsService],
})
export class IngredientsModule {}
