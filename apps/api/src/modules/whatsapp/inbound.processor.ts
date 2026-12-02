import { Inject, Injectable, Logger, OnApplicationShutdown, OnModuleInit } from "@nestjs/common";
import { DelayedError, Worker } from "bullmq";
import type IORedis from "ioredis";
import type { Pool } from "@munshi/db";
import { waIdentity } from "../../common/security/wa-identity";
import { env } from "../../config/env";
import { PG_POOL } from "../../common/database/database.module";
import { withUserLock } from "../../common/database/tx";
import { INBOUND_QUEUE_NAME, InboundJob, REDIS } from "../../common/queue/queue.module";
import { DocumentsService, sniffDocumentMime, cleanFilename } from "../documents/documents.service";
import { ReceiptPipeline } from "../finance/receipt.pipeline";
import { OrchestratorService } from "../orchestration/orchestrator.service";
import { IngestionService } from "./ingestion.service";
import { extractLinkCode } from "./link-code";
import { LinkingService } from "./linking.service";
import { MediaRejectedError, MediaService } from "./media.service";
import { parseSaveCaption } from "./media-type";
import { VoiceService } from "./voice.service";
import { WhatsappClient } from "../messaging/whatsapp.client";

interface InboundRow {
  id: string;
  user_id: string | null;
  wa_hash: string;
  wa_enc: Buffer;
  text: string | null;
  message_type: string;
  media_id: string | null;
  media_storage_key: string | null;
  media_filename: string | null;
  reply_to_provider_id: string | null;
  status: string;
}

type FinalStatus = "done" | "needs_review" | "failed";

const SWEEP_INTERVAL_MS = 60_000;
const TURN_RETRY_MS = 300;
/** An earlier message stuck for longer than this no longer blocks the ones behind it. */
const TURN_STALE_MINUTES = 5;

const MEDIA_REJECTED_REPLY: Record<string, string> = {
  too_large: "That file is too large. Please send a smaller one.",
  unsupported_type: "I can read JPEG, PNG or WebP photos, save PDFs and photos as documents, and transcribe voice notes.",
  download_failed: "I couldn't download that file. Please try sending it again.",
};

@Injectable()
export class InboundProcessor implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(InboundProcessor.name);
  private worker?: Worker<InboundJob>;
  private sweeper?: NodeJS.Timeout;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: IORedis,
    private readonly ingestion: IngestionService,
    private readonly linking: LinkingService,
    private readonly whatsapp: WhatsappClient,
    private readonly media: MediaService,
    private readonly receipts: ReceiptPipeline,
    private readonly documents: DocumentsService,
    private readonly voice: VoiceService,
    private readonly orchestrator: OrchestratorService,
  ) {}

  onModuleInit() {
    this.worker = new Worker<InboundJob>(
      INBOUND_QUEUE_NAME,
      async (job, token) => {
        // A user's messages run strictly in arrival order. A message that is not next yet goes back to the
        // queue for a moment instead of holding a worker slot, so it can never starve the one it waits for.
        if (await this.mustWait(job.data.inboundMessageId)) {
          await job.moveToDelayed(Date.now() + TURN_RETRY_MS, token);
          throw new DelayedError();
        }
        return this.process(job.data.inboundMessageId);
      },
      { connection: this.redis, concurrency: 5 },
    );
    this.worker.on("failed", (job, err) => this.log.error(`job ${job?.id} failed: ${err.message}`));

    this.sweeper = setInterval(() => void this.sweep().catch((e) => this.log.error(`sweep: ${e.message}`)), SWEEP_INTERVAL_MS);
    void this.sweep().catch((e) => this.log.error(`sweep: ${e.message}`));
  }

  async onApplicationShutdown() {
    if (this.sweeper) clearInterval(this.sweeper);
    await this.worker?.close();
  }

  /** Recovers messages that were persisted but never queued (e.g. Redis was down at ingestion time). */
  private async sweep() {
    const { rows } = await this.pool.query<{ id: string }>(
      "SELECT id FROM inbound_messages WHERE status = 'received' AND received_at < now() - interval '1 minute' LIMIT 100",
    );
    for (const r of rows) await this.ingestion.enqueue(r.id);
  }

  /** True while an earlier message from the same user is still waiting or running. */
  private async mustWait(inboundMessageId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `SELECT 1 FROM inbound_messages me
        WHERE me.id = $1 AND me.user_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM inbound_messages e
                       WHERE e.user_id = me.user_id AND e.seq < me.seq AND e.status IN ('received', 'processing')
                         AND e.received_at > now() - make_interval(mins => $2))`,
      [inboundMessageId, TURN_STALE_MINUTES],
    );
    return (rowCount ?? 0) > 0;
  }

  async process(inboundMessageId: string): Promise<void> {
    const { rows } = await this.pool.query<InboundRow>(
      "SELECT id, user_id, wa_hash, wa_enc, text, message_type, media_id, media_storage_key, media_filename, reply_to_provider_id, status FROM inbound_messages WHERE id = $1",
      [inboundMessageId],
    );
    const msg = rows[0];
    // At-least-once delivery: finished messages are skipped. A manual retry resets the status to 'received'.
    if (!msg || ["done", "needs_review", "failed"].includes(msg.status)) return;

    await this.pool.query("UPDATE inbound_messages SET status = 'processing' WHERE id = $1", [msg.id]);
    if (msg.user_id) {
      const userId = msg.user_id;
      await withUserLock(this.pool, userId, () => this.handleLinked(msg, userId));
    } else {
      await this.handleUnlinked(msg);
    }
  }

  private async handleUnlinked(msg: InboundRow): Promise<void> {
    const code = msg.text ? extractLinkCode(msg.text) : null;
    if (!code) {
      await this.finish(msg.id, "done", null);
      return this.reply(null, msg, "Hi! I'm Munshi. Open the dashboard, choose Link WhatsApp, and send me the code you get there.");
    }
    if (await this.linking.isLockedOut(msg.wa_hash)) {
      await this.finish(msg.id, "done", "link_locked");
      return this.reply(null, msg, "Too many attempts. Please wait a few minutes and try again.");
    }
    const userId = await this.linking.completeLink(waIdentity().decrypt(msg.wa_enc), code, msg.id);
    if (!userId) {
      await this.finish(msg.id, "done", "invalid_link_code");
      return this.reply(null, msg, "That code is invalid or has expired. Generate a new one in the dashboard.");
    }
    await this.finish(msg.id, "done", null);
    await this.reply(userId, msg, "You're linked! Send me a receipt photo, a note or a reminder.");
  }

  private async handleLinked(msg: InboundRow, userId: string): Promise<void> {
    if (msg.message_type === "image") {
      const save = parseSaveCaption(msg.text);
      return save ? this.handleDocument(msg, userId, save.name) : this.handleReceiptImage(msg, userId);
    }
    if (msg.message_type === "document") return this.handleDocument(msg, userId, msg.media_filename);
    if (msg.message_type === "audio") return this.handleVoice(msg, userId);

    if (msg.message_type === "text" && msg.text) {
      const result = await this.orchestrator.handle({ inboundMessageId: msg.id, userId, text: msg.text, replyToProviderId: msg.reply_to_provider_id });
      await this.finish(msg.id, result.status, result.error);
      await this.reply(userId, msg, result.reply);
      return this.sendDocuments(userId, msg, result.documentIds);
    }

    await this.finish(msg.id, "done", null);
    await this.reply(userId, msg, "I can read text, receipt photos and voice notes, and save documents. Send a PDF or a photo captioned \"save\".");
  }

  private async handleDocument(msg: InboundRow, userId: string, name: string | null): Promise<void> {
    try {
      const bytes = await this.media.fetchFile(userId, msg);
      if (!sniffDocumentMime(bytes)) throw new MediaRejectedError("unsupported_type");
      const { document, created } = await this.documents.store(userId, bytes, cleanFilename(name ?? undefined));
      await this.finish(msg.id, "done", null);
      await this.reply(
        userId,
        msg,
        created
          ? `Saved “${document.title}” to your documents.${env.AI_PROVIDER === "openai" ? " I'll read it and remind you before it expires, if it has an expiry date." : ""}`
          : `“${document.title}” is already in your documents.`,
      );
    } catch (err) {
      if (!(err instanceof MediaRejectedError)) throw err;
      await this.finish(msg.id, "failed", err.reason);
      await this.reply(userId, msg, err.reason === "unsupported_type" ? "I can only save PDFs and JPEG, PNG or WebP photos." : MEDIA_REJECTED_REPLY[err.reason]!);
    }
  }

  private async handleVoice(msg: InboundRow, userId: string): Promise<void> {
    try {
      let text = msg.text;
      if (!text) {
        const heard = await this.voice.transcribe(userId, msg);
        if (!heard.ok) {
          await this.finish(msg.id, "failed", heard.error);
          return this.reply(userId, msg, heard.reply);
        }
        text = heard.text;
      }
      const result = await this.orchestrator.handle({ inboundMessageId: msg.id, userId, text, replyToProviderId: msg.reply_to_provider_id });
      await this.finish(msg.id, result.status, result.error);
      const heardAs = text.length > 200 ? `${text.slice(0, 199)}…` : text;
      await this.reply(userId, msg, `🎙 “${heardAs}”\n${result.reply}`);
      await this.sendDocuments(userId, msg, result.documentIds);
    } catch (err) {
      if (!(err instanceof MediaRejectedError)) throw err;
      await this.finish(msg.id, "failed", err.reason);
      await this.reply(userId, msg, err.reason === "unsupported_type" ? "I couldn't play that audio. Please try again or type it." : MEDIA_REJECTED_REPLY[err.reason]!);
    }
  }

  private async handleReceiptImage(msg: InboundRow, userId: string): Promise<void> {
    try {
      const media = await this.media.fetchImage(userId, msg);
      const result = await this.receipts.process({ userId, inboundMessageId: msg.id, caption: msg.text, media });
      await this.finish(msg.id, result.status, result.error);
      await this.reply(userId, msg, result.reply, result.transactionId);
    } catch (err) {
      if (!(err instanceof MediaRejectedError)) throw err; // transient: retried with backoff
      await this.finish(msg.id, "failed", err.reason);
      await this.reply(userId, msg, MEDIA_REJECTED_REPLY[err.reason]!);
    }
  }

  private async finish(id: string, status: FinalStatus, error: string | null): Promise<void> {
    await this.pool.query("UPDATE inbound_messages SET status = $2, error = $3, processed_at = now() WHERE id = $1", [id, status, error]);
  }

  /** Saved documents the user asked for, sent as files after the reply. A file that cannot be sent is reported, not retried. */
  private async sendDocuments(userId: string, msg: InboundRow, documentIds: string[] | undefined): Promise<void> {
    for (const documentId of documentIds ?? []) {
      try {
        const file = await this.documents.file(userId, documentId);
        const filename = file.filename ?? (file.mime === "application/pdf" ? "document.pdf" : "document");
        const sent = await this.whatsapp.sendFile({ userId, toWaId: waIdentity().decrypt(msg.wa_enc), bytes: file.bytes, mime: file.mime, filename, inReplyTo: msg.id, documentId });
        if (sent.status === "failed") await this.reply(userId, msg, "I couldn't send that file right now. You can download it from your documents in the dashboard.");
      } catch (err) {
        this.log.error(`sending document ${documentId} for message ${msg.id} failed: ${(err as Error).message}`);
      }
    }
  }

  /** The message is finished first, so a failed reply is recorded on the outbound row instead of re-running the handler. */
  private async reply(userId: string | null, msg: InboundRow, body: string, transactionId?: string): Promise<void> {
    try {
      await this.pool.query("UPDATE inbound_messages SET reply_text = $2 WHERE id = $1", [msg.id, body.slice(0, 2000)]);
      await this.whatsapp.sendText({
        userId,
        toWaId: waIdentity().decrypt(msg.wa_enc),
        body,
        inReplyTo: msg.id,
        entityType: transactionId ? "transaction" : undefined,
        entityId: transactionId,
      });
    } catch (err) {
      this.log.error(`reply for message ${msg.id} failed: ${(err as Error).message}`);
    }
  }
}
