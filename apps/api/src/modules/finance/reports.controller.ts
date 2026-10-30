import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Response } from "express";
import {
  budgetCreateSchema,
  budgetUpdateSchema,
  recurringCreateSchema,
  recurringUpdateSchema,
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
import { RecurringService } from "./recurring.service";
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

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Get("export.csv")
  async exportCsv(@CurrentUser() u: AuthUser, @Query() q: unknown, @Res() res: Response) {
    const params = q as Record<string, string | undefined>;
    const range = parseOrThrow(reportRangeQuerySchema, { from: params.from, to: params.to });
    const type = params.type === "expense" || params.type === "income" || params.type === "refund" ? params.type : undefined;
    const csv = await this.reports.exportCsv(u.id, range, type);
    res
      .set({
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="munshi-transactions.csv"',
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      })
      .send(csv);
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

@Controller("recurring")
@UseGuards(SessionGuard)
export class RecurringController {
  constructor(private readonly recurring: RecurringService) {}

  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.recurring.list(u.id);
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Body() body: unknown) {
    return this.recurring.create(u.id, parseOrThrow(recurringCreateSchema, body));
  }

  @Patch(":id")
  update(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.recurring.setActive(u.id, id, parseOrThrow(recurringUpdateSchema, body).active);
  }

  @Delete(":id")
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    await this.recurring.remove(u.id, id);
  }
}
