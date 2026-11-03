import { Inject, Injectable, Logger, OnApplicationShutdown, OnModuleInit } from "@nestjs/common";
import type { Pool, PoolClient } from "@munshi/db";
import { waIdentity } from "../../common/security/wa-identity";
import { PG_POOL } from "../../common/database/database.module";
import { WhatsappClient } from "../messaging/whatsapp.client";
import { nextOccurrence } from "./recurrence";

const TICK_MS = 30_000;
const MAX_PER_TICK = 50;
/** Meta's window is 24h; the margin avoids sending free-form text right at the edge. */
const SERVICE_WINDOW_MS = 23 * 3_600_000;

type Channel = "whatsapp_service" | "whatsapp_template" | "dashboard";

interface Due {
  id: string;
  user_id: string;
  title: string;
  scheduled_at: Date;
  timezone: string;
  recurrence_rule: string | null;
  next_fire_at: Date;
}

/**
 * Postgres is the source of truth for reminders. This loop claims due rows with SKIP LOCKED, so several
 * API instances can run it safely, and a Redis flush cannot lose a reminder. Delivery is at-least-once:
 * the unique (reminder_id, fire_at, channel) key stops duplicate rows, and a crash between send and
 * commit re-sends rather than dropping the reminder.
 */
@Injectable()
export class ReminderScheduler implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(ReminderScheduler.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly whatsapp: WhatsappClient,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    void this.tick();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let fired = 0;
    try {
      while (fired < MAX_PER_TICK && (await this.fireNext())) fired++;
    } catch (err) {
      this.log.error(`reminder tick failed: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
    return fired;
  }

  private async fireNext(): Promise<boolean> {
    const c = await this.pool.connect();
    try {
      await c.query("BEGIN");
      const due = (
        await c.query<Due>(
          `SELECT id, user_id, title, scheduled_at, timezone, recurrence_rule, next_fire_at
             FROM reminders WHERE status = 'active' AND next_fire_at <= now()
            ORDER BY next_fire_at LIMIT 1 FOR UPDATE SKIP LOCKED`,
        )
      ).rows[0];
      if (!due) {
        await c.query("ROLLBACK");
        return false;
      }
      await this.deliver(c, due);
      await this.advance(c, due);
      await c.query("COMMIT");
      return true;
    } catch (err) {
      await c.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      c.release();
    }
  }

  private async deliver(c: PoolClient, r: Due): Promise<void> {
    const account = (
      await c.query<{ phone_e164_enc: Buffer; last_inbound_at: Date | null }>(
        "SELECT phone_e164_enc, last_inbound_at FROM whatsapp_accounts WHERE user_id = $1 AND status = 'verified'",
        [r.user_id],
      )
    ).rows[0];

    let channel: Channel = "dashboard";
    let template: { id: string; name: string; language: string } | undefined;
    if (account) {
      const inWindow = account.last_inbound_at != null && Date.now() - account.last_inbound_at.getTime() < SERVICE_WINDOW_MS;
      if (inWindow) {
        channel = "whatsapp_service";
      } else {
        // Outside the window only an approved template may be sent, and only to users who opted in.
        template = (
          await c.query<{ id: string; name: string; language: string }>(
            `SELECT t.id, t.name, t.language FROM message_templates t
              WHERE t.name = 'munshi_reminder' AND t.status = 'approved'
                AND EXISTS (SELECT 1 FROM user_consents u WHERE u.user_id = $1 AND u.channel = 'whatsapp'
                              AND u.purpose = 'reminder_templates' AND u.revoked_at IS NULL)
              LIMIT 1`,
            [r.user_id],
          )
        ).rows[0];
        if (template) channel = "whatsapp_template";
      }
    }

    const claimed = await this.claim(c, r, channel);
    if (!claimed) return; // this fire time was already delivered on this channel

    let outcome: { status: string; outboundId?: string } = { status: "pending_user" };
    if (channel !== "dashboard") {
      try {
        const res =
          channel === "whatsapp_service"
            ? await this.whatsapp.sendText({ userId: r.user_id, toWaId: waIdentity().decrypt(account!.phone_e164_enc), body: `Reminder: ${r.title}`, entityType: "reminder", entityId: r.id })
            : await this.whatsapp.sendTemplate({
                userId: r.user_id,
                toWaId: waIdentity().decrypt(account!.phone_e164_enc),
                templateId: template!.id,
                templateName: template!.name,
                language: template!.language,
                bodyParams: [r.title],
                entityType: "reminder",
                entityId: r.id,
              });
        outcome = { status: res.status, outboundId: res.outboundId };
      } catch (err) {
        this.log.error(`reminder ${r.id} send failed: ${(err as Error).message}`);
        outcome = { status: "failed" };
      }
    }
    await c.query("UPDATE reminder_deliveries SET status = $2, outbound_message_id = $3 WHERE id = $1", [claimed, outcome.status, outcome.outboundId ?? null]);

    // A reminder must never be silently dropped: if WhatsApp could not carry it, the dashboard does.
    if (channel !== "dashboard" && outcome.status !== "sent") {
      const fallback = await this.claim(c, r, "dashboard");
      if (fallback) await c.query("UPDATE reminder_deliveries SET status = 'pending_user' WHERE id = $1", [fallback]);
    }
  }

  private async claim(c: PoolClient, r: Due, channel: Channel): Promise<string | null> {
    const { rows } = await c.query<{ id: string }>(
      `INSERT INTO reminder_deliveries (user_id, reminder_id, fire_at, channel, status)
       VALUES ($1, $2, $3, $4, 'sending') ON CONFLICT (reminder_id, fire_at, channel) DO NOTHING RETURNING id`,
      [r.user_id, r.id, r.next_fire_at, channel],
    );
    return rows[0]?.id ?? null;
  }

  private async advance(c: PoolClient, r: Due): Promise<void> {
    // After downtime only one catch-up delivery is sent; later occurrences resume the normal cadence.
    const next = r.recurrence_rule ? nextOccurrence(r.recurrence_rule, r.scheduled_at.getTime(), r.timezone, Math.max(Date.now(), r.next_fire_at.getTime())) : null;
    if (next) {
      await c.query("UPDATE reminders SET last_fired_at = $2, next_fire_at = $3, version = version + 1 WHERE id = $1", [r.id, r.next_fire_at, new Date(next)]);
    } else {
      await c.query("UPDATE reminders SET last_fired_at = $2, next_fire_at = NULL, status = 'completed', version = version + 1 WHERE id = $1", [r.id, r.next_fire_at]);
    }
  }
}
