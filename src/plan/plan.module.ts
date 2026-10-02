import { Module } from "@nestjs/common";
import { SettingsModule } from "../settings/settings.module";
import { EntriesService } from "./entries.service";
import { PlanController } from "./plan.controller";
import { SuggestionsService } from "./suggestions.service";
import { WeeksService } from "./weeks.service";

@Module({
  imports: [SettingsModule],
  controllers: [PlanController],
  providers: [WeeksService, EntriesService, SuggestionsService],
  exports: [WeeksService],
})
export class PlanModule {}
