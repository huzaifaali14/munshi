import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { AccountController } from "./account.controller";
import { AccountService } from "./account.service";
import { ExportsService } from "./exports.service";

@Module({
  imports: [AuthModule],
  controllers: [AccountController],
  providers: [ExportsService, AccountService],
  exports: [AccountService],
})
export class AccountModule {}
