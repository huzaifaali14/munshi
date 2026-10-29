import { Module } from "@nestjs/common";
import { AiModule } from "../ai/ai.module";
import { ReceiptPipeline } from "./receipt.pipeline";

@Module({
  imports: [AiModule],
  providers: [ReceiptPipeline],
  exports: [ReceiptPipeline],
})
export class FinanceModule {}
