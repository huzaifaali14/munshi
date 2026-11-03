import { Body, Controller, Delete, Get, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { documentListQuerySchema, documentUpdateSchema, type AuthUser } from "@munshi/contracts";
import { parseOrThrow } from "../../common/validation";
import { AiModule } from "../ai/ai.module";
import { AuthModule } from "../auth/auth.module";
import { CurrentUser, SessionGuard } from "../auth/session.guard";
import { DocumentAnalysisService } from "./document-analysis.service";
import { DocumentExpiryService } from "./document-expiry.service";
import { cleanFilename, DocumentsService } from "./documents.service";

/** The upload body is the raw file (see main.ts); the name travels in the X-Filename header. */
@Controller("documents")
@UseGuards(SessionGuard)
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post()
  upload(@CurrentUser() u: AuthUser, @Req() req: Request) {
    return this.documents.upload(u.id, req.body as Buffer, cleanFilename(req.header("x-filename")));
  }

  @Get()
  list(@CurrentUser() u: AuthUser, @Query() query: unknown) {
    const q = parseOrThrow(documentListQuerySchema, query);
    return this.documents.list(u.id, q.q, q.type, q.limit);
  }

  @Patch(":id")
  update(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.documents.update(u.id, id, parseOrThrow(documentUpdateSchema, body));
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post(":id/rescan")
  @HttpCode(200)
  rescan(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    return this.documents.rescan(u.id, id);
  }

  @Get(":id/file")
  async file(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string, @Res() res: Response) {
    const f = await this.documents.file(u.id, id);
    // Served as a download with a fixed type so an uploaded file can never run as a page in our origin.
    res
      .set({
        "content-type": f.mime,
        "content-disposition": `attachment; filename="document.${f.mime === "application/pdf" ? "pdf" : f.mime.split("/")[1]}"`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      })
      .send(f.bytes);
  }

  @Delete(":id")
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param("id", ParseUUIDPipe) id: string) {
    await this.documents.remove(u.id, id);
  }
}

@Module({ imports: [AuthModule, AiModule], controllers: [DocumentsController], providers: [DocumentsService, DocumentExpiryService, DocumentAnalysisService], exports: [DocumentsService] })
export class DocumentsModule {}
