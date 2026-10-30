import { Module } from "@nestjs/common";
import { AiModule } from "../ai/ai.module";
import { FinanceModule } from "../finance/finance.module";
import { OrganizerModule } from "../organizer/organizer.module";
import { OrchestratorService } from "./orchestrator.service";

@Module({
  imports: [AiModule, FinanceModule, OrganizerModule],
  providers: [OrchestratorService],
  exports: [OrchestratorService],
})
export class OrchestrationModule {}
