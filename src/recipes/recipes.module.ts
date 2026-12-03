import { Module } from "@nestjs/common";
import { FilesModule } from "../files/files.module";
import { IngredientsModule } from "../ingredients/ingredients.module";
import { RecipesController } from "./recipes.controller";
import { ExcerptBackfillService } from "./excerpt-backfill.service";
import { RecipesService } from "./recipes.service";

@Module({
  imports: [IngredientsModule, FilesModule],
  controllers: [RecipesController],
  providers: [RecipesService, ExcerptBackfillService],
})
export class RecipesModule {}
