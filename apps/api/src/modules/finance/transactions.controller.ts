import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { Response } from "express";
import {
  expenseCreateSchema,
  expenseUpdateSchema,
  incomeCreateSchema,
  incomeUpdateSchema,
  transactionListQuerySchema,
  type AuthUser,
} from "@munshi/contracts";
import { z } from "zod";
import { parseOrThrow } from "../../common/validation";
import { CurrentUser, SessionGuard } from "../auth/session.guard";
import { TransactionsService } from "./transactions.service";

const idempotencyKeySchema = z.string().min(8).max(100).optional();

@Controller("expenses")
@UseGuards(SessionGuard)
export class ExpensesController {
  constructor(private readonly tx: TransactionsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    return this.tx.list(user.id, "expense", parseOrThrow(transactionListQuerySchema, query));
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() body: unknown, @Headers("idempotency-key") key?: string) {
    return this.tx.create(user.id, "expense", parseOrThrow(expenseCreateSchema, body), parseOrThrow(idempotencyKeySchema, key));
  }

  @Get(":id")
  get(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    return this.tx.getExpense(user.id, id);
  }

  @Patch(":id")
  update(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.tx.update(user.id, "expense", id, parseOrThrow(expenseUpdateSchema, body));
  }

  @Delete(":id")
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    await this.tx.remove(user.id, "expense", id);
  }

  @Post(":id/confirm")
  @HttpCode(200)
  confirm(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    return this.tx.confirm(user.id, id);
  }
}

@Controller("income")
@UseGuards(SessionGuard)
export class IncomeController {
  constructor(private readonly tx: TransactionsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    return this.tx.list(user.id, "income", parseOrThrow(transactionListQuerySchema, query));
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() body: unknown, @Headers("idempotency-key") key?: string) {
    return this.tx.create(user.id, "income", parseOrThrow(incomeCreateSchema, body), parseOrThrow(idempotencyKeySchema, key));
  }

  @Get(":id")
  get(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    return this.tx.getIncome(user.id, id);
  }

  @Patch(":id")
  update(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.tx.update(user.id, "income", id, parseOrThrow(incomeUpdateSchema, body));
  }

  @Delete(":id")
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    await this.tx.remove(user.id, "income", id);
  }
}

@Controller()
@UseGuards(SessionGuard)
export class CatalogController {
  constructor(private readonly tx: TransactionsService) {}

  @Get("categories")
  categories(@CurrentUser() user: AuthUser, @Query("kind") kind?: string) {
    return this.tx.categories(user.id, kind === "expense" || kind === "income" ? kind : undefined);
  }

  @Get("receipts/:id/file")
  async receiptFile(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string, @Res() res: Response) {
    const { bytes, mime } = await this.tx.receiptFile(user.id, id);
    res
      .set({
        "content-type": mime,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": "default-src 'none'",
      })
      .send(bytes);
  }
}
