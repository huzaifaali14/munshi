import { Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { z } from "zod";
import type { AuthUser } from "@munshi/contracts";
import { parseOrThrow } from "../../common/validation";
import { AuthModule } from "../auth/auth.module";
import { CurrentUser, SessionGuard } from "../auth/session.guard";
import { DocumentsModule } from "../documents/documents.module";
import { TRASH_KINDS, TrashService } from "./trash.service";

@Controller("trash")
@UseGuards(SessionGuard)
export class TrashController {
  constructor(private readonly trash: TrashService) {}

  @Get()
  async list(@CurrentUser() u: AuthUser) {
    return { items: await this.trash.list(u.id) };
  }

  @Post(":kind/:id/restore")
  @HttpCode(204)
  async restore(@CurrentUser() u: AuthUser, @Param("kind") kind: string, @Param("id", ParseUUIDPipe) id: string) {
    await this.trash.restore(u.id, parseOrThrow(z.enum(TRASH_KINDS), kind), id);
  }
}

@Module({ imports: [AuthModule, DocumentsModule], controllers: [TrashController], providers: [TrashService], exports: [TrashService] })
export class TrashModule {}
