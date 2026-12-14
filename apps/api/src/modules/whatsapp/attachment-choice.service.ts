import { Inject, Injectable } from "@nestjs/common";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { choiceQuestion, parseChoice, type Choice } from "./attachment-choice";

const ACTION = "attachment_choice";
const ASK_HOURS = 24;
/** Photos sent together (an album) are answered together. */
const GROUP_MINUTES = 10;

export interface WaitingAttachment {
  pendingId: string;
  inboundId: string;
}

/** Photos and files sent without a word of explanation wait here until the user says what they are. */
@Injectable()
export class AttachmentChoiceService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Returns the question to send. Asking twice for one message (a retried job) keeps a single entry. */
  async ask(userId: string, inboundId: string, kind: "photo" | "file"): Promise<string> {
    await this.pool.query(
      `INSERT INTO pending_actions (user_id, inbound_message_id, action_type, payload_json, expires_at)
       SELECT $1, $2, $3, '{}', now() + make_interval(hours => $4)
        WHERE NOT EXISTS (SELECT 1 FROM pending_actions WHERE inbound_message_id = $2 AND action_type = $3 AND status = 'open')`,
      [userId, inboundId, ACTION, ASK_HOURS],
    );
    return choiceQuestion((await this.group(userId)).length, kind);
  }

  /** What this message answers, if it answers a waiting question. A retried message gets the same attachments again. */
  async answerOf(userId: string, inboundId: string, text: string, replyTo: string | null): Promise<{ choice: Choice; waiting: WaitingAttachment[] } | null> {
    const parsed = parseChoice(text);
    if (!parsed) return null;
    const mine = await this.pool.query<{ id: string; inbound_message_id: string }>(
      "SELECT p.id, p.inbound_message_id FROM pending_actions p JOIN inbound_messages m ON m.id = p.inbound_message_id WHERE p.user_id = $1 AND p.action_type = $2 AND p.payload_json->>'answered_by' = $3 ORDER BY m.seq",
      [userId, ACTION, inboundId],
    );
    let waiting = mine.rows.map((r): WaitingAttachment => ({ pendingId: r.id, inboundId: r.inbound_message_id }));
    if (waiting.length === 0) {
      waiting = await this.group(userId, replyTo);
      if (waiting.length === 0) return null;
      if (!replyTo && (await this.aboutSomethingElse(userId, inboundId, waiting[waiting.length - 1]!.inboundId, parsed.numbered))) return null;
      await this.pool.query("UPDATE pending_actions SET payload_json = payload_json || jsonb_build_object('answered_by', $2::text) WHERE id = ANY($1::uuid[])", [waiting.map((w) => w.pendingId), inboundId]);
    }
    return { choice: parsed.choice, waiting };
  }

  async close(waiting: WaitingAttachment[], status: "confirmed" | "cancelled"): Promise<void> {
    await this.pool.query("UPDATE pending_actions SET status = $2 WHERE id = ANY($1::uuid[])", [waiting.map((w) => w.pendingId), status]);
  }

  /** The attachment whose message or question was replied to; otherwise the latest one and those sent just before it. */
  private async group(userId: string, replyTo: string | null = null): Promise<WaitingAttachment[]> {
    const { rows } = await this.pool.query<{ id: string; inbound_message_id: string }>(
      `WITH open AS (
         SELECT p.id, p.inbound_message_id, m.seq, m.received_at, m.provider_message_id
           FROM pending_actions p JOIN inbound_messages m ON m.id = p.inbound_message_id
          WHERE p.user_id = $1 AND p.action_type = $2 AND p.status = 'open' AND p.expires_at > now())
       SELECT id, inbound_message_id FROM open
        WHERE CASE WHEN $3::text IS NULL
                   THEN received_at >= (SELECT max(received_at) FROM open) - make_interval(mins => $4)
                   ELSE provider_message_id = $3 OR inbound_message_id IN (SELECT in_reply_to FROM outbound_messages WHERE user_id = $1 AND provider_message_id = $3) END
        ORDER BY seq`,
      [userId, ACTION, replyTo, GROUP_MINUTES],
    );
    return rows.map((r) => ({ pendingId: r.id, inboundId: r.inbound_message_id }));
  }

  /** After the photo, the bot asked another question that a number answers, or the user sent a link that "save it" points to. */
  private async aboutSomethingElse(userId: string, inboundId: string, attachmentId: string, numbered: boolean): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `SELECT 1 FROM inbound_messages m
        WHERE m.user_id = $1 AND m.seq > (SELECT seq FROM inbound_messages WHERE id = $3) AND m.seq < (SELECT seq FROM inbound_messages WHERE id = $2)
          AND (EXISTS (SELECT 1 FROM pending_actions p WHERE p.inbound_message_id = m.id AND p.action_type IN ('save_text', 'pick_item', 'confirm_items') AND p.status = 'open' AND p.expires_at > now())
               OR ($4 AND (m.reply_text LIKE '%Which one should I send?%'
                        OR EXISTS (SELECT 1 FROM pending_actions p WHERE p.inbound_message_id = m.id AND p.action_type = 'date_clarification' AND p.status = 'open' AND p.expires_at > now())))
               OR (NOT $4 AND m.text ~* 'https?://'))
        LIMIT 1`,
      [userId, inboundId, attachmentId, numbered],
    );
    return (rowCount ?? 0) > 0;
  }
}
