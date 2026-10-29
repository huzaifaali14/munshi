import { Inject, Injectable, Logger, OnApplicationShutdown, OnModuleInit } from "@nestjs/common";
import { Worker } from "bullmq";
import type IORedis from "ioredis";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { withUserLock } from "../../common/database/tx";
import { INBOUND_QUEUE_NAME, InboundJob, REDIS } from "../../common/queue/queue.module";
import { IngestionService } from "./ingestion.service";
import { extractLinkCode } from "./link-code";
import { LinkingService } from "./linking.service";
import { WhatsappClient } from "./whatsapp.client";

interface InboundRow {
  id: string;
  user_id: string | null;
  wa_id: string;
  text: string | null;
  message_type: string;
  status: string;
}

const SWEEP_INTERVAL_MS = 60_000;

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
  ) {}

  onModuleInit() {
    this.worker = new Worker<InboundJob>(INBOUND_QUEUE_NAME, (job) => this.process(job.data.inboundMessageId), {
      connection: this.redis,
      concurrency: 5,
    });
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

  async process(inboundMessageId: string): Promise<void> {
    const { rows } = await this.pool.query<InboundRow>(
      "SELECT id, user_id, wa_id, text, message_type, status FROM inbound_messages WHERE id = $1",
      [inboundMessageId],
    );
    const msg = rows[0];
    if (!msg || msg.status === "done") return; // at-least-once delivery: handled messages are skipped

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
      await this.finish(msg.id, null);
      return this.reply(null, msg, "Hi! I'm Munshi. Open the dashboard, choose Link WhatsApp, and send me the code you get there.");
    }
    if (await this.linking.isLockedOut(msg.wa_id)) {
      await this.finish(msg.id, "link_locked");
      return this.reply(null, msg, "Too many attempts. Please wait a few minutes and try again.");
    }
    const userId = await this.linking.completeLink(msg.wa_id, code, msg.id);
    if (!userId) {
      await this.finish(msg.id, "invalid_link_code");
      return this.reply(null, msg, "That code is invalid or has expired. Generate a new one in the dashboard.");
    }
    await this.finish(msg.id, null);
    await this.reply(userId, msg, "You're linked! Send me a receipt photo, a note or a reminder.");
  }

  private async handleLinked(msg: InboundRow, userId: string): Promise<void> {
    // Placeholder until the orchestration module lands.
    await this.finish(msg.id, null);
    await this.reply(userId, msg, "Got it. I can't process that kind of message just yet.");
  }

  private async finish(id: string, error: string | null): Promise<void> {
    await this.pool.query("UPDATE inbound_messages SET status = 'done', error = $2, processed_at = now() WHERE id = $1", [id, error]);
  }

  /** Marked done first, so a failed reply is recorded on the outbound row instead of re-running the handler. */
  private async reply(userId: string | null, msg: InboundRow, body: string): Promise<void> {
    try {
      await this.whatsapp.sendText({ userId, toWaId: msg.wa_id, body, inReplyTo: msg.id });
    } catch (err) {
      this.log.error(`reply for message ${msg.id} failed: ${(err as Error).message}`);
    }
  }
}
