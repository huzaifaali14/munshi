import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { env } from "../../config/env";

export interface SendTextInput {
  userId: string | null;
  toWaId: string;
  body: string;
  inReplyTo?: string;
  entityType?: string;
  entityId?: string;
}

@Injectable()
export class WhatsappClient {
  private readonly log = new Logger(WhatsappClient.name);

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /**
   * Free-form reply, valid inside the 24h customer service window (i.e. replies to an inbound message).
   * The outbound row is written first so a crash after the API call cannot lose the record.
   */
  async sendText(input: SendTextInput): Promise<void> {
    const { rows } = await this.pool.query<{ id: string }>(
      `INSERT INTO outbound_messages (user_id, recipient_wa_id, send_mode, in_reply_to, entity_type, entity_id, status)
       VALUES ($1, $2, 'service', $3, $4, $5, 'queued') RETURNING id`,
      [input.userId, input.toWaId, input.inReplyTo ?? null, input.entityType ?? null, input.entityId ?? null],
    );
    const id = rows[0]!.id;

    if (!env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID) {
      this.log.warn(`WhatsApp credentials not set; reply ${id} recorded but not sent`);
      await this.pool.query("UPDATE outbound_messages SET status = 'not_sent' WHERE id = $1", [id]);
      return;
    }

    try {
      const res = await fetch(`https://graph.facebook.com/${env.GRAPH_API_VERSION}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
        method: "POST",
        headers: { authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: input.toWaId,
          type: "text",
          text: { body: input.body },
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        messages?: { id: string }[];
        error?: { code?: number };
      };
      if (!res.ok || !json.messages?.[0]) {
        await this.pool.query(
          "UPDATE outbound_messages SET status = 'failed', error_code = $2, attempts = attempts + 1 WHERE id = $1",
          [id, String(json.error?.code ?? res.status)],
        );
        // Transient failures are retried by the job; the access token is never logged.
        if (res.status >= 500 || res.status === 429) throw new Error(`WhatsApp send failed (${res.status})`);
        return;
      }
      await this.pool.query(
        "UPDATE outbound_messages SET status = 'sent', provider_message_id = $2, sent_at = now(), attempts = attempts + 1 WHERE id = $1",
        [id, json.messages[0].id],
      );
    } catch (err) {
      await this.pool.query("UPDATE outbound_messages SET status = 'failed' WHERE id = $1 AND status = 'queued'", [id]);
      throw err;
    }
  }
}
