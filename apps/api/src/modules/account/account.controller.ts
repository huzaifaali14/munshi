import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Res, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Response } from "express";
import { accountDeleteSchema, type AuthUser } from "@munshi/contracts";
import { env } from "../../config/env";
import { parseOrThrow } from "../../common/validation";
import { CurrentUser, SessionGuard } from "../auth/session.guard";
import { AccountService } from "./account.service";
import { ExportsService } from "./exports.service";

@Controller()
@UseGuards(SessionGuard)
export class AccountController {
  constructor(
    private readonly exports: ExportsService,
    private readonly account: AccountService,
  ) {}

  @Throttle({ default: { limit: 3, ttl: 3_600_000 } })
  @Post("exports")
  create(@CurrentUser() user: AuthUser) {
    return this.exports.create(user.id);
  }

  @Get("exports/:id")
  get(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    return this.exports.get(user.id, id);
  }

  @Get("exports/:id/download")
  async download(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string, @Res() res: Response) {
    const bytes = await this.exports.download(user.id, id);
    res
      .set({
        "content-type": "application/json",
        "content-disposition": 'attachment; filename="munshi-export.json"',
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      })
      .send(bytes);
  }

  @Throttle({ default: { limit: 3, ttl: 3_600_000 } })
  @Post("account/delete")
  @HttpCode(202)
  async delete(@CurrentUser() user: AuthUser, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    parseOrThrow(accountDeleteSchema, body);
    const result = await this.account.requestDeletion(user.id);
    res.clearCookie(env.SESSION_COOKIE_NAME, { httpOnly: true, secure: env.NODE_ENV === "production", sameSite: "lax", path: "/" });
    return result;
  }
}
