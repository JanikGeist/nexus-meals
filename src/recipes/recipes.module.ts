import { Module } from "@nestjs/common";
import { FilesModule } from "../files/files.module";
import { IngredientsModule } from "../ingredients/ingredients.module";
import { RecipesController } from "./recipes.controller";
import { RecipesService } from "./recipes.service";

@Module({
  imports: [IngredientsModule, FilesModule],
  controllers: [RecipesController],
  providers: [RecipesService],
})
export class RecipesModule {}
