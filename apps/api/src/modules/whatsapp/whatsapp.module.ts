import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { InboundProcessor } from "./inbound.processor";
import { IngestionService } from "./ingestion.service";
import { LinkController } from "./link.controller";
import { LinkingService } from "./linking.service";
import { WebhookController } from "./webhook.controller";
import { WhatsappClient } from "./whatsapp.client";

@Module({
  imports: [AuthModule],
  controllers: [WebhookController, LinkController],
  providers: [IngestionService, LinkingService, WhatsappClient, InboundProcessor],
})
export class WhatsappModule {}
