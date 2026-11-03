import { Inject, Injectable } from "@nestjs/common";
import type { Queue } from "bullmq";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { INBOUND_QUEUE, InboundJob } from "../../common/queue/queue.module";
import { waIdentity } from "../../common/security/wa-identity";
import { env } from "../../config/env";
import type { InboundMessage, StatusEvent, WebhookPayload } from "./whatsapp.schemas";

const STATUS_RANK_SQL = `(CASE $1::text WHEN 'queued' THEN 0 WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 WHEN 'read' THEN 3 ELSE 4 END)`;

@Injectable()
export class IngestionService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(INBOUND_QUEUE) private readonly queue: Queue<InboundJob>,
  ) {}

  /** `opts.mediaStorageKey` is used by the dev simulator, which stores the file itself instead of via Meta. */
  async ingest(payload: WebhookPayload, opts: { mediaStorageKey?: string } = {}): Promise<void> {
    for (const entry of payload.entry) {
      for (const change of entry.changes) {
        if (change.field !== "messages") continue;
        const { metadata, messages, statuses } = change.value;
        const target = env.WHATSAPP_PHONE_NUMBER_ID;
        if (target && metadata?.phone_number_id && metadata.phone_number_id !== target) continue;

        for (const message of messages ?? []) await this.ingestMessage(message, opts.mediaStorageKey ?? null);
        for (const status of statuses ?? []) await this.applyStatus(status);
      }
    }
  }

  /** Durable first: persist with a unique provider id, then enqueue. A replay never creates a second row. */
  private async ingestMessage(m: InboundMessage, mediaStorageKey: string | null): Promise<void> {
    // The number is only held in memory here: the database gets a blind index for lookups and an encrypted copy for replies.
    const identity = waIdentity();
    const waHash = identity.hash(m.from);
    const account = await this.pool.query<{ user_id: string }>(
      "SELECT user_id FROM whatsapp_accounts WHERE phone_hash = $1 AND status = 'verified'",
      [waHash],
    );
    const userId = account.rows[0]?.user_id ?? null;
    const media = m.image ?? m.audio ?? m.document;
    const text = m.text?.body ?? m.image?.caption ?? m.document?.caption ?? null;

    const inserted = await this.pool.query<{ id: string }>(
      `INSERT INTO inbound_messages
         (user_id, provider_message_id, wa_hash, message_type, text, media_id, media_storage_key, reply_to_provider_id, received_at, media_filename, wa_enc)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, to_timestamp($9), $10, $11)
       ON CONFLICT (provider_message_id) DO NOTHING
       RETURNING id`,
      [userId, m.id, waHash, m.type, text, media?.id ?? null, mediaStorageKey, m.context?.id ?? null, Number(m.timestamp), m.document?.filename?.slice(0, 300) ?? null, identity.encrypt(m.from)],
    );

    let id = inserted.rows[0]?.id;
    if (id) {
      if (userId) {
        await this.pool.query("UPDATE whatsapp_accounts SET last_inbound_at = now() WHERE phone_hash = $1", [waHash]);
      }
    } else {
      // Replay. Re-enqueue only if an earlier attempt persisted but never reached the queue.
      const existing = await this.pool.query<{ id: string; status: string }>(
        "SELECT id, status FROM inbound_messages WHERE provider_message_id = $1",
        [m.id],
      );
      if (existing.rows[0]?.status !== "received") return;
      id = existing.rows[0].id;
    }
    await this.enqueue(id);
  }

  async enqueue(inboundMessageId: string): Promise<void> {
    await this.queue.add(
      "process",
      { inboundMessageId },
      {
        // Idempotent: the same message cannot be queued twice. A manual retry must remove the old job first.
        jobId: inboundMessageId,
        attempts: 5,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: { age: 86_400, count: 1000 },
        removeOnFail: { age: 7 * 86_400 },
      },
    );
  }

  /** Delivery receipts: status only moves forward, so out-of-order or duplicate events are harmless. */
  private async applyStatus(s: StatusEvent): Promise<void> {
    const errorCode = s.errors?.[0]?.code != null ? String(s.errors[0].code) : null;
    await this.pool.query(
      `UPDATE outbound_messages SET status = $1::text, error_code = COALESCE($3, error_code)
        WHERE provider_message_id = $2
          AND (CASE status WHEN 'queued' THEN 0 WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 WHEN 'read' THEN 3 ELSE 4 END)
              < ${STATUS_RANK_SQL}`,
      [s.status, s.id, errorCode],
    );
  }
}
