import { Module } from "@nestjs/common";
import { AiModule } from "../ai/ai.module";
import { DocumentsModule } from "../documents/documents.module";
import { FinanceModule } from "../finance/finance.module";
import { OrganizerModule } from "../organizer/organizer.module";
import { SearchModule } from "../search/search.module";
import { AgentService } from "./agent.service";
import { AgentToolsService } from "./agent-tools";
import { OrchestratorService } from "./orchestrator.service";

@Module({
  imports: [AiModule, DocumentsModule, FinanceModule, OrganizerModule, SearchModule],
  providers: [OrchestratorService, AgentService, AgentToolsService],
  exports: [OrchestratorService],
})
export class OrchestrationModule {}
