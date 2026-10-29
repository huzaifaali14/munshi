import { Module } from "@nestjs/common";
import { DatabaseModule } from "./common/database/database.module";
import { QueueModule } from "./common/queue/queue.module";
import { StorageModule } from "./common/storage/storage.module";
import { AuthModule } from "./modules/auth/auth.module";
import { OrganizerModule } from "./modules/organizer/organizer.module";
import { HealthModule } from "./modules/health/health.module";
import { WhatsappModule } from "./modules/whatsapp/whatsapp.module";

@Module({ imports: [DatabaseModule, QueueModule, StorageModule, AuthModule, WhatsappModule, OrganizerModule, HealthModule] })
export class AppModule {}
