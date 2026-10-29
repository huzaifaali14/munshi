import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { FinanceModule } from "../finance/finance.module";
import { InboundProcessor } from "./inbound.processor";
import { IngestionService } from "./ingestion.service";
import { LinkController } from "./link.controller";
import { LinkingService } from "./linking.service";
import { MediaService } from "./media.service";
import { WebhookController } from "./webhook.controller";
import { WhatsappClient } from "./whatsapp.client";

@Module({
  imports: [AuthModule, FinanceModule],
  controllers: [WebhookController, LinkController],
  providers: [IngestionService, LinkingService, WhatsappClient, MediaService, InboundProcessor],
})
export class WhatsappModule {}
