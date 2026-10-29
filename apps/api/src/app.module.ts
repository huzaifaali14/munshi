import { Module } from "@nestjs/common";
import { DatabaseModule } from "./common/database/database.module";
import { AuthModule } from "./modules/auth/auth.module";
import { HealthModule } from "./modules/health/health.module";

@Module({ imports: [DatabaseModule, AuthModule, HealthModule] })
export class AppModule {}
