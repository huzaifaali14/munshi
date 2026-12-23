import { Inject, Injectable, Logger, OnApplicationShutdown, OnModuleInit } from "@nestjs/common";
import { DelayedError, Worker } from "bullmq";
import type IORedis from "ioredis";
import type { Pool } from "@munshi/db";
import { waIdentity } from "../../common/security/wa-identity";
import { env } from "../../config/env";
import { PG_POOL } from "../../common/database/database.module";
import { withUserLock } from "../../common/database/tx";
import { INBOUND_QUEUE_NAME, InboundJob, REDIS } from "../../common/queue/queue.module";
import { DocumentsService, sniffDocumentMime, cleanFilename, extensionOf, SUPPORTED_FILES } from "../documents/documents.service";
import { ReceiptPipeline } from "../finance/receipt.pipeline";
import { OrchestratorService } from "../orchestration/orchestrator.service";
import { AttachmentChoiceService, type WaitingAttachment } from "./attachment-choice.service";
import type { Choice } from "./attachment-choice";
import { IngestionService } from "./ingestion.service";
import { extractLinkCode } from "./link-code";
import { LinkingService } from "./linking.service";
import { MediaRejectedError, MediaService } from "./media.service";
import { parseNoteCaption, parseSaveCaption } from "./media-type";
import { AiDocumentService } from "../ai/ai.module";
import { AiUsageService } from "../ai/ai-usage.service";
import { localReader, readsWell } from "../ai/reader.client";
import { todayInTimeZone } from "../../common/time";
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

/** A file sent with these words is a bill to log, not a document to keep. */
const EXPENSE_CAPTION = /\b(?:receipt|bill|expense|paid|spent)\b/i;

const INBOUND_COLUMNS = "id, user_id, wa_hash, wa_enc, text, message_type, media_id, media_storage_key, media_filename, reply_to_provider_id, status";

type FinalStatus = "done" | "needs_review" | "failed";

const SWEEP_INTERVAL_MS = 60_000;
const TURN_RETRY_MS = 300;
/** An earlier message stuck for longer than this no longer blocks the ones behind it. */
const TURN_STALE_MINUTES = 5;

const MEDIA_REJECTED_REPLY: Record<string, string> = {
  too_large: "That file is too large. Please send a smaller one.",
  unsupported_type: `I can read ${SUPPORTED_FILES}, and listen to voice notes.`,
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
    private readonly choices: AttachmentChoiceService,
    private readonly orchestrator: OrchestratorService,
    private readonly ai: AiDocumentService,
    private readonly aiUsage: AiUsageService,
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
    this.worker.on("failed", (job, err) => {
      this.log.error(`job ${job?.id} failed: ${err.message}`);
      if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) void this.giveUp(job.data.inboundMessageId).catch((e) => this.log.error(`giving up on ${job.id}: ${e.message}`));
    });

    this.sweeper = setInterval(() => void this.sweep().catch((e) => this.log.error(`sweep: ${e.message}`)), SWEEP_INTERVAL_MS);
    void this.sweep().catch((e) => this.log.error(`sweep: ${e.message}`));
  }

  async onApplicationShutdown() {
    if (this.sweeper) clearInterval(this.sweeper);
    await this.worker?.close();
  }

  /** Every retry failed. The user is told, and the messages waiting behind this one can go on. */
  private async giveUp(inboundMessageId: string): Promise<void> {
    const msg = (
      await this.pool.query<InboundRow>(`UPDATE inbound_messages SET status = 'failed', error = 'retries_exhausted', processed_at = now() WHERE id = $1 AND status IN ('received', 'processing') RETURNING ${INBOUND_COLUMNS}`, [inboundMessageId])
    ).rows[0];
    if (msg) await this.reply(msg.user_id, msg, "Sorry, something went wrong with that message. Please send it again.");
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
      `SELECT ${INBOUND_COLUMNS} FROM inbound_messages WHERE id = $1`,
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
    const attachment = msg.message_type === "image" || msg.message_type === "document";
    if (attachment && !msg.text?.trim()) return this.askAboutAttachment(msg, userId);
    const asNote = attachment ? parseNoteCaption(msg.text) : null;
    if (asNote) return this.handleNote(msg, userId, asNote.title);
    if (msg.message_type === "image") {
      const save = parseSaveCaption(msg.text);
      return save ? this.handleDocument(msg, userId, save.name) : this.handleReceiptImage(msg, userId);
    }
    if (msg.message_type === "document") {
      const save = parseSaveCaption(msg.text);
      if (!save && EXPENSE_CAPTION.test(msg.text!)) return this.handleReceiptImage(msg, userId);
      return this.handleDocument(msg, userId, save?.name ?? msg.media_filename ?? msg.text);
    }
    if (msg.message_type === "audio") return this.handleVoice(msg, userId);

    if (msg.message_type === "text" && msg.text) {
      const answered = await this.answerAttachment(msg, userId, msg.text);
      if (answered) return this.reply(userId, msg, answered.reply, answered.transactionId);
      const result = await this.orchestrator.handle({ inboundMessageId: msg.id, userId, text: msg.text, replyToProviderId: msg.reply_to_provider_id });
      await this.finish(msg.id, result.status, result.error);
      await this.reply(userId, msg, result.reply);
      return this.sendDocuments(userId, msg, result.documentIds);
    }

    await this.finish(msg.id, "done", null);
    await this.reply(userId, msg, "I can read text, receipt photos and voice notes, and save documents. Send a PDF or a photo captioned \"save\".");
  }

  /** No caption: nothing is read or saved until the user says what it is. The bytes are fetched now because Meta's copy expires. */
  private async askAboutAttachment(msg: InboundRow, userId: string): Promise<void> {
    try {
      if (!sniffDocumentMime(await this.media.fetchFile(userId, msg))) throw new MediaRejectedError("unsupported_type");
      const question = await this.choices.ask(userId, msg.id, msg.message_type === "image" ? "photo" : "file");
      await this.finish(msg.id, "done", null);
      await this.reply(userId, msg, question);
    } catch (err) {
      if (!(err instanceof MediaRejectedError)) throw err;
      await this.finish(msg.id, "failed", err.reason);
      await this.reply(userId, msg, MEDIA_REJECTED_REPLY[err.reason]!);
    }
  }

  /** The user's "1", "2"... for photos or files they sent without a caption. Null when the message is about something else. */
  private async answerAttachment(msg: InboundRow, userId: string, text: string): Promise<{ reply: string; transactionId?: string } | null> {
    const answer = await this.choices.answerOf(userId, msg.id, text, msg.reply_to_provider_id);
    if (!answer) return null;
    const results: { reply: string; transactionId?: string }[] = [];
    if (answer.choice.kind === "ignore") results.push({ reply: answer.waiting.length > 1 ? "Okay, I didn't save them." : "Okay, I didn't save it." });
    else for (const [i, w] of answer.waiting.entries()) results.push(await this.applyChoice(userId, w, answer.choice, { inboundId: msg.id, seq: 100 + i }));
    // Links the expenses to this message too, so "undo" right after the answer finds them.
    for (const [seq, r] of results.entries()) {
      if (!r.transactionId) continue;
      await this.pool.query(
        `INSERT INTO message_actions (user_id, inbound_message_id, seq, action_type, payload_json, status, result_text, entity_type, entity_id)
         VALUES ($1, $2, $3, 'receipt.log', '{"type":"receipt.log"}', 'done', $4, 'transaction', $5) ON CONFLICT (inbound_message_id, seq) DO NOTHING`,
        [userId, msg.id, seq, r.reply, r.transactionId],
      );
    }
    await this.choices.close(answer.waiting, answer.choice.kind === "ignore" ? "cancelled" : "confirmed");
    await this.finish(msg.id, "done", null);
    return { reply: results.map((r) => r.reply).join("\n"), transactionId: results.length === 1 ? results[0]!.transactionId : undefined };
  }

  /** Safe to repeat: a file is stored once by its content and a receipt is logged once per message. */
  private async applyChoice(userId: string, waiting: WaitingAttachment, choice: Choice, answeredBy: { inboundId: string; seq: number }): Promise<{ reply: string; transactionId?: string }> {
    const row = (await this.pool.query<InboundRow>(`SELECT ${INBOUND_COLUMNS} FROM inbound_messages WHERE id = $1 AND user_id = $2`, [waiting.inboundId, userId])).rows[0]!;
    const lines: string[] = [];
    let transactionId: string | undefined;
    try {
      if (choice.kind === "document" || choice.kind === "both") {
        const name = choice.kind === "document" ? choice.name : null;
        lines.push(await this.storeDocument(row, userId, name ?? row.media_filename ?? "Photo", answeredBy));
      }
      if (choice.kind === "expense" || choice.kind === "both") {
        const result = await this.receipts.process({ userId, inboundMessageId: row.id, caption: null, media: await this.media.fetchReceipt(userId, row) });
        await this.finish(row.id, result.status, result.error);
        lines.push(result.reply);
        transactionId = result.transactionId;
      }
    } catch (err) {
      if (!(err instanceof MediaRejectedError)) throw err;
      lines.push(MEDIA_REJECTED_REPLY[err.reason]!);
    }
    return { reply: lines.join("\n"), transactionId };
  }

  private async storeDocument(msg: InboundRow, userId: string, name: string | null, savedBy: { inboundId: string; seq: number }): Promise<string> {
    const bytes = await this.media.fetchFile(userId, msg);
    if (!sniffDocumentMime(bytes)) throw new MediaRejectedError("unsupported_type");
    const { document, created } = await this.documents.store(userId, bytes, cleanFilename(name ?? undefined));
    if (!created) return `“${document.title}” is already in your documents.`;
    // Lets "undo" find this document instead of whatever was saved before it.
    await this.pool.query(
      `INSERT INTO message_actions (user_id, inbound_message_id, seq, action_type, payload_json, status, entity_type, entity_id)
       VALUES ($1, $2, $3, 'document.save', $4, 'done', 'document', $5) ON CONFLICT (inbound_message_id, seq) DO NOTHING`,
      [userId, savedBy.inboundId, savedBy.seq, JSON.stringify({ type: "document.save", payload: { title: document.title } }), document.id],
    );
    return `Saved “${document.title}” to your documents.${env.AI_PROVIDER === "openai" ? " I'll read it and remind you before it expires, if it has an expiry date." : ""}`;
  }

  private async handleDocument(msg: InboundRow, userId: string, name: string | null): Promise<void> {
    try {
      const reply = await this.storeDocument(msg, userId, name, { inboundId: msg.id, seq: 0 });
      await this.finish(msg.id, "done", null);
      await this.reply(userId, msg, reply);
    } catch (err) {
      if (!(err instanceof MediaRejectedError)) throw err;
      await this.finish(msg.id, "failed", err.reason);
      await this.reply(userId, msg, err.reason === "unsupported_type" ? `I can only save ${SUPPORTED_FILES}.` : MEDIA_REJECTED_REPLY[err.reason]!);
    }
  }

  /** "Save as notes for dieting" on a photo or file: its text is read and kept as a note, not the picture as a document. */
  private async handleNote(msg: InboundRow, userId: string, title: string | null): Promise<void> {
    try {
      const bytes = await this.media.fetchFile(userId, msg);
      const mime = sniffDocumentMime(bytes);
      if (!mime) throw new MediaRejectedError("unsupported_type");
      const text = await this.readText(userId, bytes, mime, msg.media_filename);
      if (text === "limit") {
        await this.finish(msg.id, "done", "ai_limit");
        return this.reply(userId, msg, "I've reached today's reading limit, so I couldn't read this one. Type the note, or try again tomorrow.");
      }
      if (!text) {
        await this.finish(msg.id, "done", "no_text");
        return this.reply(userId, msg, 'I couldn\'t find any text to keep as a note. Type it as a message, or caption the photo "save" to keep it as a document.');
      }
      const result = await this.orchestrator.saveNote({ inboundMessageId: msg.id, userId, text: msg.text ?? "", replyToProviderId: msg.reply_to_provider_id }, title, text);
      await this.finish(msg.id, result.status, result.error);
      await this.reply(userId, msg, result.reply);
    } catch (err) {
      if (!(err instanceof MediaRejectedError)) throw err;
      await this.finish(msg.id, "failed", err.reason);
      await this.reply(userId, msg, MEDIA_REJECTED_REPLY[err.reason]!);
    }
  }

  /** The file's text: read on our own server when it reads well, otherwise by the paid model within the daily limit. */
  private async readText(userId: string, bytes: Buffer, mime: string, filename: string | null): Promise<string | null | "limit"> {
    const read = await localReader()?.read(bytes, mime);
    if (read?.status === "ok" && readsWell(read.value)) return read.value.text;
    if (!(await this.aiUsage.allowed(userId))) return "limit";
    await this.aiUsage.reserve(userId);
    const timezone = (await this.pool.query<{ timezone: string }>("SELECT timezone FROM users WHERE id = $1", [userId])).rows[0]?.timezone ?? "UTC";
    try {
      const res = await this.ai.analyzeDocument({ bytes, mime, filename, today: todayInTimeZone(timezone) });
      await this.aiUsage.addCost(userId, res.costMicros);
      return res.analysis.extracted_text?.trim() || (read?.status === "ok" ? read.value.text : null) || null;
    } catch (err) {
      this.log.warn(`reading a note photo failed: ${(err as Error).message}`);
      return read?.status === "ok" && read.value.text ? read.value.text : null;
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
      const heardAs = text.length > 200 ? `${text.slice(0, 199)}…` : text;
      const answered = await this.answerAttachment(msg, userId, text);
      if (answered) return this.reply(userId, msg, `🎙 “${heardAs}”\n${answered.reply}`, answered.transactionId);
      const result = await this.orchestrator.handle({ inboundMessageId: msg.id, userId, text, replyToProviderId: msg.reply_to_provider_id });
      await this.finish(msg.id, result.status, result.error);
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
      const media = await this.media.fetchReceipt(userId, msg);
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
        const ext = extensionOf(file.mime);
        const name = file.filename ?? "document";
        // Phones pick the app to open a file by its extension; photos open without one.
        const filename = file.mime.startsWith("image/") || name.toLowerCase().endsWith(`.${ext}`) ? name : `${name}.${ext}`;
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
