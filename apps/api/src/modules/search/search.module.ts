import { Body, Controller, HttpCode, Module, Post, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { searchRequestSchema, type AuthUser } from "@munshi/contracts";
import { parseOrThrow } from "../../common/validation";
import { AuthModule } from "../auth/auth.module";
import { CurrentUser, SessionGuard } from "../auth/session.guard";
import { SearchService } from "./search.service";

@Controller("search")
@UseGuards(SessionGuard)
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post()
  @HttpCode(200)
  async run(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    return { results: await this.search.search(user.id, parseOrThrow(searchRequestSchema, body)) };
  }
}

@Module({ imports: [AuthModule], controllers: [SearchController], providers: [SearchService], exports: [SearchService] })
export class SearchModule {}
