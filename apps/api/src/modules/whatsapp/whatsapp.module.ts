import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { FinanceModule } from "../finance/finance.module";
import { MessagingModule } from "../messaging/messaging.module";
import { OrchestrationModule } from "../orchestration/orchestration.module";
import { InboundProcessor } from "./inbound.processor";
import { IngestionService } from "./ingestion.service";
import { LinkController } from "./link.controller";
import { LinkingService } from "./linking.service";
import { MediaService } from "./media.service";
import { MessagesController } from "./messages.controller";
import { MessagesService } from "./messages.service";
import { WebhookController } from "./webhook.controller";

@Module({
  imports: [AuthModule, FinanceModule, MessagingModule, OrchestrationModule],
  controllers: [WebhookController, LinkController, MessagesController],
  providers: [IngestionService, LinkingService, MediaService, MessagesService, InboundProcessor],
})
export class WhatsappModule {}
