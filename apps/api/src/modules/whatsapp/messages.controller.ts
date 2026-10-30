import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { AuthUser } from "@munshi/contracts";
import { CurrentUser, SessionGuard } from "../auth/session.guard";
import { MessagesService } from "./messages.service";

@Controller("messages")
@UseGuards(SessionGuard)
export class MessagesController {
  constructor(private readonly messages: MessagesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query("status") status?: string) {
    return this.messages.list(user.id, status);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post(":id/retry")
  @HttpCode(202)
  async retry(@CurrentUser() user: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    await this.messages.retry(user.id, id);
    return { queued: true };
  }
}
