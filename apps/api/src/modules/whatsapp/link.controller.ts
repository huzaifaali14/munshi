import { Controller, Delete, Get, HttpCode, Post, UseGuards } from "@nestjs/common";
import type { AuthUser } from "@munshi/contracts";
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

  @Post("link-code")
  @HttpCode(200)
  linkCode(@CurrentUser() user: AuthUser) {
    return this.linking.createLinkCode(user.id);
  }

  @Delete("link")
  @HttpCode(204)
  async unlink(@CurrentUser() user: AuthUser) {
    await this.linking.unlink(user.id);
  }
}
