import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from "@nestjs/common";
import {
  budgetCreateSchema,
  budgetUpdateSchema,
  reportRangeQuerySchema,
  savingsContributionSchema,
  savingsGoalCreateSchema,
  savingsGoalUpdateSchema,
  trendsQuerySchema,
  type AuthUser,
} from "@munshi/contracts";
import { parseOrThrow } from "../../common/validation";
import { CurrentUser, SessionGuard } from "../auth/session.guard";
import { BudgetsService } from "./budgets.service";
import { ReportsService } from "./reports.service";
import { SavingsService } from "./savings.service";

@Controller("reports")
@UseGuards(SessionGuard)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get("summary")
  summary(@CurrentUser() u: AuthUser, @Query() q: unknown) {
    return this.reports.summary(u.id, parseOrThrow(reportRangeQuerySchema, q));
  }

  @Get("categories")
  categories(@CurrentUser() u: AuthUser, @Query() q: unknown) {
    return this.reports.categories(u.id, parseOrThrow(reportRangeQuerySchema, q));
  }

  @Get("trends")
  trends(@CurrentUser() u: AuthUser, @Query() q: unknown) {
    return this.reports.trends(u.id, parseOrThrow(trendsQuerySchema, q).months);
  }
}

@Controller("budgets")
@UseGuards(SessionGuard)
export class BudgetsController {
  constructor(private readonly budgets: BudgetsService) {}

  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.budgets.list(u.id);
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.budgets.create(u.id, parseOrThrow(budgetCreateSchema, body));
  }

  @Patch(":id")
  update(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.budgets.update(u.id, id, parseOrThrow(budgetUpdateSchema, body));
  }

  @Delete(":id")
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    await this.budgets.remove(u.id, id);
  }
}

@Controller("savings-goals")
@UseGuards(SessionGuard)
export class SavingsController {
  constructor(private readonly savings: SavingsService) {}

  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.savings.list(u.id);
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.savings.create(u.id, parseOrThrow(savingsGoalCreateSchema, body));
  }

  @Patch(":id")
  update(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.savings.update(u.id, id, parseOrThrow(savingsGoalUpdateSchema, body));
  }

  @Delete(":id")
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    await this.savings.remove(u.id, id);
  }

  @Post(":id/contributions")
  @HttpCode(200)
  contribute(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.savings.contribute(u.id, id, parseOrThrow(savingsContributionSchema, body));
  }
}
