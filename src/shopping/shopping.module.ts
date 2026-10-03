import { Module } from "@nestjs/common";
import { IngredientsModule } from "../ingredients/ingredients.module";
import { ShoppingController } from "./shopping.controller";
import { PlanShoppingService } from "./plan-shopping.service";
import { ShoppingService } from "./shopping.service";

@Module({
  imports: [IngredientsModule],
  controllers: [ShoppingController],
  providers: [ShoppingService, PlanShoppingService],
  exports: [ShoppingService],
})
export class ShoppingModule {}
