import { Throttle } from "@nestjs/throttler";
import { Body, Controller, Delete, Get, HttpCode, Patch, Post, UseGuards } from "@nestjs/common";
import { whatsappConsentSchema, type AuthUser } from "@munshi/contracts";
import { parseOrThrow } from "../../common/validation";
import { CurrentUser, SessionGuard } from "../auth/session.guard";
import { LinkingService } from "./linking.service";

@Controller("whatsapp")
@UseGuards(SessionGuard)
export class LinkController {
  constructor(private readonly linking: LinkingService) {}

  @Get("status")
  status(@CurrentUser() user: AuthUser) {
    return this.linking.status(user.id);
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post("link-code")
  @HttpCode(200)
  linkCode(@CurrentUser() user: AuthUser) {
    return this.linking.createLinkCode(user.id);
  }

  @Patch("consents")
  @HttpCode(204)
  async consents(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    await this.linking.setReminderConsent(user.id, parseOrThrow(whatsappConsentSchema, body).reminder_templates);
  }

  @Delete("link")
  @HttpCode(204)
  async unlink(@CurrentUser() user: AuthUser) {
    await this.linking.unlink(user.id);
  }
}
