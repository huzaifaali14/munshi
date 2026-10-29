import { Module } from "@nestjs/common";
import { AiModule } from "../ai/ai.module";
import { AuthModule } from "../auth/auth.module";
import { ReceiptPipeline } from "./receipt.pipeline";
import { CatalogController, ExpensesController, IncomeController } from "./transactions.controller";
import { TransactionsService } from "./transactions.service";

@Module({
  imports: [AiModule, AuthModule],
  controllers: [ExpensesController, IncomeController, CatalogController],
  providers: [ReceiptPipeline, TransactionsService],
  exports: [ReceiptPipeline, TransactionsService],
})
export class FinanceModule {}
