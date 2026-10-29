import { ConflictException, Inject, Injectable, ServiceUnavailableException } from "@nestjs/common";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { withTransaction } from "../../common/database/tx";
import { encryptString, hmacHex, parseKey } from "../../common/security/crypto";
import { env } from "../../config/env";
import { hashToken } from "../auth/auth.util";
import { generateLinkCode } from "./link-code";

const CODE_TTL_MINUTES = 10;
const MAX_FAILED_ATTEMPTS = 5;

@Injectable()
export class LinkingService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  private secrets() {
    if (!env.PHONE_ENCRYPTION_KEY || !env.PHONE_HASH_PEPPER) {
      throw new ServiceUnavailableException("Phone encryption is not configured");
    }
    return { key: parseKey(env.PHONE_ENCRYPTION_KEY), pepper: env.PHONE_HASH_PEPPER };
  }

  async createLinkCode(userId: string) {
    this.secrets();
    const existing = await this.pool.query(
      "SELECT 1 FROM whatsapp_accounts WHERE user_id = $1 AND status = 'verified'",
      [userId],
    );
    if (existing.rowCount) throw new ConflictException("WhatsApp is already linked");

    const code = generateLinkCode();
    await withTransaction(this.pool, async (c) => {
      await c.query("UPDATE whatsapp_link_codes SET used_at = now() WHERE user_id = $1 AND used_at IS NULL", [userId]);
      await c.query(
        `INSERT INTO whatsapp_link_codes (user_id, code_hash, expires_at)
         VALUES ($1, $2, now() + make_interval(mins => $3))`,
        [userId, hashToken(code), CODE_TTL_MINUTES],
      );
    });
    return { code, expires_in_seconds: CODE_TTL_MINUTES * 60, business_number: env.WHATSAPP_DISPLAY_NUMBER ?? null };
  }

  async status(userId: string) {
    const { rows } = await this.pool.query<{ last_inbound_at: Date | null; reminder_templates: boolean }>(
      `SELECT a.last_inbound_at,
              EXISTS (SELECT 1 FROM user_consents c WHERE c.user_id = a.user_id AND c.channel = 'whatsapp'
                        AND c.purpose = 'reminder_templates' AND c.revoked_at IS NULL) AS reminder_templates
         FROM whatsapp_accounts a WHERE a.user_id = $1 AND a.status = 'verified'`,
      [userId],
    );
    return {
      linked: rows.length > 0,
      last_inbound_at: rows[0]?.last_inbound_at?.toISOString() ?? null,
      reminder_templates: rows[0]?.reminder_templates ?? false,
    };
  }

  /** Opt-in to reminder messages sent outside the 24h window (approved template messages). */
  async setReminderConsent(userId: string, granted: boolean): Promise<void> {
    await withTransaction(this.pool, async (c) => {
      const linked = await c.query("SELECT 1 FROM whatsapp_accounts WHERE user_id = $1 AND status = 'verified'", [userId]);
      if (!linked.rowCount) throw new ConflictException("Link WhatsApp first");
      if (granted) {
        await c.query(
          `INSERT INTO user_consents (user_id, channel, purpose, evidence)
           SELECT $1, 'whatsapp', 'reminder_templates', '{"via":"dashboard"}'
            WHERE NOT EXISTS (SELECT 1 FROM user_consents WHERE user_id = $1 AND channel = 'whatsapp' AND purpose = 'reminder_templates' AND revoked_at IS NULL)`,
          [userId],
        );
      } else {
        await c.query(
          "UPDATE user_consents SET revoked_at = now() WHERE user_id = $1 AND channel = 'whatsapp' AND purpose = 'reminder_templates' AND revoked_at IS NULL",
          [userId],
        );
      }
      await c.query(
        "INSERT INTO audit_logs (user_id, actor_type, action, entity_type, entity_id) VALUES ($1, 'user', $2, 'user', $1)",
        [userId, granted ? "consent.reminder_templates.granted" : "consent.reminder_templates.revoked"],
      );
    });
  }

  async unlink(userId: string) {
    await this.pool.query("UPDATE whatsapp_accounts SET status = 'revoked' WHERE user_id = $1 AND status = 'verified'", [userId]);
    await this.pool.query(
      "UPDATE user_consents SET revoked_at = now() WHERE user_id = $1 AND channel = 'whatsapp' AND revoked_at IS NULL",
      [userId],
    );
    await this.pool.query(
      "INSERT INTO audit_logs (user_id, actor_type, action, entity_type, entity_id) VALUES ($1, 'user', 'whatsapp.unlinked', 'user', $1)",
      [userId],
    );
  }

  /** Too many wrong codes from one sender in a short window: stop accepting guesses. */
  async isLockedOut(waId: string): Promise<boolean> {
    const { rows } = await this.pool.query<{ n: string }>(
      `SELECT count(*) AS n FROM inbound_messages
        WHERE wa_id = $1 AND error = 'invalid_link_code' AND received_at > now() - interval '10 minutes'`,
      [waId],
    );
    return Number(rows[0]!.n) >= MAX_FAILED_ATTEMPTS;
  }

  /** Returns the linked user id, or null if the code is invalid/expired/used or the number belongs to another account. */
  async completeLink(waId: string, code: string, inboundMessageId: string): Promise<string | null> {
    const { key, pepper } = this.secrets();
    const e164 = `+${waId}`;

    return withTransaction(this.pool, async (c) => {
      const found = await c.query<{ id: string; user_id: string }>(
        `SELECT id, user_id FROM whatsapp_link_codes
          WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now() FOR UPDATE`,
        [hashToken(code)],
      );
      const row = found.rows[0];
      if (!row) return null;

      const upsert = await c.query(
        `INSERT INTO whatsapp_accounts (user_id, wa_id, phone_hash, phone_e164_enc, status, verified_at, last_inbound_at)
         VALUES ($1, $2, $3, $4, 'verified', now(), now())
         ON CONFLICT (wa_id) DO UPDATE
           SET user_id = EXCLUDED.user_id, status = 'verified', verified_at = now(), last_inbound_at = now(),
               phone_e164_enc = EXCLUDED.phone_e164_enc
           WHERE whatsapp_accounts.status <> 'verified' OR whatsapp_accounts.user_id = EXCLUDED.user_id
         RETURNING id`,
        [row.user_id, waId, hmacHex(e164, pepper), encryptString(e164, key)],
      );
      if (!upsert.rowCount) return null; // number is verified for a different account

      await c.query("UPDATE whatsapp_link_codes SET used_at = now() WHERE id = $1", [row.id]);
      await c.query(
        "INSERT INTO user_consents (user_id, channel, purpose, evidence) VALUES ($1, 'whatsapp', 'service_replies', $2)",
        [row.user_id, JSON.stringify({ via: "link_code", inbound_message_id: inboundMessageId })],
      );
      await c.query("UPDATE inbound_messages SET user_id = $1 WHERE id = $2", [row.user_id, inboundMessageId]);
      await c.query(
        "INSERT INTO audit_logs (user_id, actor_type, action, entity_type, entity_id) VALUES ($1, 'user', 'whatsapp.linked', 'user', $1)",
        [row.user_id],
      );
      return row.user_id;
    });
  }
}
