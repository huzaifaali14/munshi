import { Module } from "@nestjs/common";
import { AiModule } from "../ai/ai.module";
import { AuthModule } from "../auth/auth.module";
import { DocumentsModule } from "../documents/documents.module";
import { FinanceModule } from "../finance/finance.module";
import { MessagingModule } from "../messaging/messaging.module";
import { OrchestrationModule } from "../orchestration/orchestration.module";
import { AttachmentChoiceService } from "./attachment-choice.service";
import { InboundProcessor } from "./inbound.processor";
import { IngestionService } from "./ingestion.service";
import { LinkController } from "./link.controller";
import { LinkingService } from "./linking.service";
import { MediaService } from "./media.service";
import { MessagesController } from "./messages.controller";
import { MessagesService } from "./messages.service";
import { VoiceService } from "./voice.service";
import { WebhookController } from "./webhook.controller";

@Module({
  imports: [AiModule, AuthModule, DocumentsModule, FinanceModule, MessagingModule, OrchestrationModule],
  controllers: [WebhookController, LinkController, MessagesController],
  providers: [AttachmentChoiceService, IngestionService, LinkingService, MediaService, MessagesService, VoiceService, InboundProcessor],
})
export class WhatsappModule {}
