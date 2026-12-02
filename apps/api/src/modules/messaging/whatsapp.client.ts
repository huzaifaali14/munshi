import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { waIdentity } from "../../common/security/wa-identity";
import { env } from "../../config/env";

export interface SendTextInput {
  userId: string | null;
  toWaId: string;
  body: string;
  inReplyTo?: string;
  entityType?: string;
  entityId?: string;
}

export interface SendTemplateInput {
  userId: string;
  toWaId: string;
  templateId: string;
  templateName: string;
  language: string;
  bodyParams: string[];
  entityType?: string;
  entityId?: string;
}

export interface SendFileInput {
  userId: string;
  toWaId: string;
  bytes: Buffer;
  mime: string;
  filename: string;
  caption?: string;
  inReplyTo?: string;
  documentId: string;
}

/** WhatsApp shows JPEG/PNG up to 5 MB inline as photos; anything else goes as a file attachment. */
const INLINE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

export type SendStatus = "sent" | "not_sent" | "failed";

export interface SendResult {
  outboundId: string;
  status: SendStatus;
}

@Injectable()
export class WhatsappClient {
  private readonly log = new Logger(WhatsappClient.name);

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /**
   * Free-form reply, valid inside the 24h customer service window (i.e. replies to an inbound message).
   * The outbound row is written first so a crash after the API call cannot lose the record.
   */
  async sendText(input: SendTextInput): Promise<SendResult> {
    const id = await this.record(input.userId, input.toWaId, "service", null, input.inReplyTo ?? null, input.entityType, input.entityId);
    return this.dispatch(id, input.toWaId, { type: "text", text: { body: input.body } });
  }

  /** Approved template message, required to reach a user outside the customer service window. */
  async sendTemplate(input: SendTemplateInput): Promise<SendResult> {
    const id = await this.record(input.userId, input.toWaId, "template", input.templateId, null, input.entityType, input.entityId);
    return this.dispatch(id, input.toWaId, {
      type: "template",
      template: {
        name: input.templateName,
        language: { code: input.language },
        components: [{ type: "body", parameters: input.bodyParams.map((text) => ({ type: "text", text })) }],
      },
    });
  }

  /**
   * Sends a stored file: uploaded to WhatsApp's media store first (the file never gets a public URL), then sent as a
   * photo or a document. Like text replies this is only valid inside the customer service window.
   */
  async sendFile(input: SendFileInput): Promise<SendResult> {
    const id = await this.record(input.userId, input.toWaId, "service", null, input.inReplyTo ?? null, "document", input.documentId);
    if (!env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID) return this.dispatch(id, input.toWaId, {});

    const asImage = (input.mime === "image/jpeg" || input.mime === "image/png") && input.bytes.length <= INLINE_IMAGE_MAX_BYTES;
    const form = new FormData();
    form.append("messaging_product", "whatsapp");
    form.append("type", input.mime);
    form.append("file", new Blob([new Uint8Array(input.bytes)], { type: input.mime }), input.filename);
    let mediaId: string | undefined;
    let failure = "upload_error";
    try {
      const res = await fetch(`${env.GRAPH_API_BASE}/${env.GRAPH_API_VERSION}/${env.WHATSAPP_PHONE_NUMBER_ID}/media`, {
        method: "POST",
        headers: { authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}` },
        body: form,
        signal: AbortSignal.timeout(30_000),
      });
      const json = (await res.json().catch(() => ({}))) as { id?: string; error?: { code?: number } };
      if (res.ok && json.id) mediaId = json.id;
      else failure = String(json.error?.code ?? res.status);
    } catch {
      // network error or timeout: recorded below
    }
    if (!mediaId) {
      await this.pool.query("UPDATE outbound_messages SET status = 'failed', error_code = $2, attempts = attempts + 1 WHERE id = $1", [id, failure]);
      return { outboundId: id, status: "failed" };
    }
    const caption = input.caption?.slice(0, 1000);
    return this.dispatch(
      id,
      input.toWaId,
      asImage ? { type: "image", image: { id: mediaId, caption } } : { type: "document", document: { id: mediaId, filename: input.filename, caption } },
    );
  }

  private async record(
    userId: string | null,
    toWaId: string,
    mode: "service" | "template",
    templateId: string | null,
    inReplyTo: string | null,
    entityType?: string,
    entityId?: string,
  ): Promise<string> {
    const { rows } = await this.pool.query<{ id: string }>(
      `INSERT INTO outbound_messages (user_id, recipient_hash, send_mode, template_id, in_reply_to, entity_type, entity_id, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'queued') RETURNING id`,
      [userId, waIdentity().hash(toWaId), mode, templateId, inReplyTo, entityType ?? null, entityId ?? null],
    );
    return rows[0]!.id;
  }

  private async dispatch(id: string, toWaId: string, message: Record<string, unknown>): Promise<SendResult> {
    if (!env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID) {
      this.log.warn(`WhatsApp credentials not set; message ${id} recorded but not sent`);
      await this.pool.query("UPDATE outbound_messages SET status = 'not_sent' WHERE id = $1", [id]);
      return { outboundId: id, status: "not_sent" };
    }

    try {
      const res = await fetch(`${env.GRAPH_API_BASE}/${env.GRAPH_API_VERSION}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
        method: "POST",
        headers: { authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", to: toWaId, ...message }),
        signal: AbortSignal.timeout(10_000),
      });
      const json = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { code?: number } };
      if (!res.ok || !json.messages?.[0]) {
        await this.pool.query("UPDATE outbound_messages SET status = 'failed', error_code = $2, attempts = attempts + 1 WHERE id = $1", [
          id,
          String(json.error?.code ?? res.status),
        ]);
        // The access token is never logged. Transient errors surface to the caller so a job can retry.
        if (res.status >= 500 || res.status === 429) throw new Error(`WhatsApp send failed (${res.status})`);
        return { outboundId: id, status: "failed" };
      }
      await this.pool.query(
        "UPDATE outbound_messages SET status = 'sent', provider_message_id = $2, sent_at = now(), attempts = attempts + 1 WHERE id = $1",
        [id, json.messages[0].id],
      );
      return { outboundId: id, status: "sent" };
    } catch (err) {
      await this.pool.query("UPDATE outbound_messages SET status = 'failed' WHERE id = $1 AND status = 'queued'", [id]);
      throw err;
    }
  }
}
