import { ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { Queue } from "bullmq";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { withUserScope } from "../../common/database/tx";
import { INBOUND_QUEUE, InboundJob } from "../../common/queue/queue.module";
import { IngestionService } from "./ingestion.service";

export interface ProcessedMessage {
  id: string;
  received_at: string;
  message_type: string;
  status: string;
  error: string | null;
  /** Clipped: enough to recognise the message, not the whole content. */
  preview: string | null;
}

const RETRYABLE = ["failed", "needs_review"];

@Injectable()
export class MessagesService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(INBOUND_QUEUE) private readonly queue: Queue<InboundJob>,
    private readonly ingestion: IngestionService,
  ) {}

  /** Messages that did not complete cleanly, so failures are visible rather than silent. */
  list(userId: string, status?: string): Promise<ProcessedMessage[]> {
    const statuses = status && RETRYABLE.includes(status) ? [status] : RETRYABLE;
    return withUserScope(this.pool, userId, async (c) =>
      (
        await c.query<{ id: string; received_at: Date; message_type: string; status: string; error: string | null; text: string | null }>(
          `SELECT id, received_at, message_type, status, error, text FROM inbound_messages
            WHERE user_id = $1 AND status = ANY($2) ORDER BY received_at DESC LIMIT 50`,
          [userId, statuses],
        )
      ).rows.map((r) => ({
        id: r.id,
        received_at: r.received_at.toISOString(),
        message_type: r.message_type,
        status: r.status,
        error: r.error,
        preview: r.text ? (r.text.length > 80 ? `${r.text.slice(0, 79)}…` : r.text) : null,
      })),
    );
  }

  /**
   * Re-runs a failed message. Completed work is never repeated: records are protected by their dedupe keys,
   * and only the failed parts (an unreadable receipt, failed actions) are cleared so they can be attempted again.
   */
  async retry(userId: string, id: string): Promise<void> {
    await withUserScope(this.pool, userId, async (c) => {
      const row = (await c.query<{ status: string }>("SELECT status FROM inbound_messages WHERE id = $1 AND user_id = $2 FOR UPDATE", [id, userId])).rows[0];
      if (!row) throw new NotFoundException();
      if (!RETRYABLE.includes(row.status)) throw new ConflictException("Only failed or flagged messages can be retried");

      await c.query("DELETE FROM receipts WHERE inbound_message_id = $1 AND user_id = $2 AND transaction_id IS NULL", [id, userId]);
      await c.query("UPDATE message_actions SET status = 'pending', result_text = NULL WHERE inbound_message_id = $1 AND user_id = $2 AND status = 'failed'", [id, userId]);
      await c.query("UPDATE inbound_messages SET status = 'received', error = NULL, processed_at = NULL WHERE id = $1 AND user_id = $2", [id, userId]);
      await c.query(
        "INSERT INTO audit_logs (user_id, actor_type, action, entity_type, entity_id) VALUES ($1, 'user', 'message.retried', 'inbound_message', $2)",
        [userId, id],
      );
    });
    // The finished job (same id) must go before re-queueing, or the queue would ignore the new one.
    await this.queue.remove(id).catch(() => undefined);
    await this.ingestion.enqueue(id);
  }
}
