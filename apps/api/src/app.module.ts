import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { env } from "./config/env";
import { DatabaseModule } from "./common/database/database.module";
import { QueueModule } from "./common/queue/queue.module";
import { StorageModule } from "./common/storage/storage.module";
import { AccountModule } from "./modules/account/account.module";
import { AuthModule } from "./modules/auth/auth.module";
import { SearchModule } from "./modules/search/search.module";
import { OrganizerModule } from "./modules/organizer/organizer.module";
import { MetricsModule } from "./modules/metrics/metrics.module";
import { HealthModule } from "./modules/health/health.module";
import { DocumentsModule } from "./modules/documents/documents.module";
import { TrashModule } from "./modules/trash/trash.module";
import { WhatsappModule } from "./modules/whatsapp/whatsapp.module";

@Module({
  imports: [
    // Per-IP limits, in memory per instance. Sensitive routes tighten this with @Throttle; webhooks are exempt.
    ThrottlerModule.forRoot([{ name: "default", ttl: 60_000, limit: env.THROTTLE_LIMIT }]),
    DatabaseModule, QueueModule,
    StorageModule,
    AuthModule,
    AccountModule,
    WhatsappModule,
    OrganizerModule,
    SearchModule,
    DocumentsModule,
    TrashModule,
    HealthModule,
    MetricsModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
