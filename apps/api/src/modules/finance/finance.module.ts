import { Module } from "@nestjs/common";
import { AiModule } from "../ai/ai.module";
import { AuthModule } from "../auth/auth.module";
import { AnalyticsService } from "./analytics.service";
import { FxService } from "./fx.service";
import { BudgetsService } from "./budgets.service";
import { ReceiptPipeline } from "./receipt.pipeline";
import { BudgetsController, RecurringController, ReportsController, SavingsController } from "./reports.controller";
import { RecurringService } from "./recurring.service";
import { ReportsService } from "./reports.service";
import { SavingsService } from "./savings.service";
import { CatalogController, ExpensesController, IncomeController } from "./transactions.controller";
import { TransactionsService } from "./transactions.service";

@Module({
  imports: [AiModule, AuthModule],
  controllers: [ExpensesController, IncomeController, CatalogController, ReportsController, BudgetsController, SavingsController, RecurringController],
  providers: [FxService, AnalyticsService, RecurringService, ReceiptPipeline, TransactionsService, ReportsService, BudgetsService, SavingsService],
  exports: [AnalyticsService, ReceiptPipeline, TransactionsService, ReportsService, BudgetsService, SavingsService],
})
export class FinanceModule {}
