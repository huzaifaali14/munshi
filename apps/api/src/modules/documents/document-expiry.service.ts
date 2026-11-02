import { Inject, Injectable } from "@nestjs/common";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { withUserScope } from "../../common/database/tx";
import { localToInstant, todayInTimeZone } from "../../common/time";

/** Days before the expiry date at which the user is reminded. */
export const EXPIRY_LEAD_DAYS = [30, 7] as const;
const REMINDER_HOUR = 9;
const SOON_MS = 2 * 60_000;

export interface PlannedReminder {
  key: string;
  at: number;
}

const addDays = (date: string, days: number) => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

/**
 * Pure planning step. Reminders go out at 09:00 local on each lead day that is still ahead. A document that
 * is already inside the last lead window gets one near-immediate reminder instead, unless it has expired.
 */
export function planExpiryReminders(docId: string, expiry: string, timeZone: string, now: number): PlannedReminder[] {
  const planned: PlannedReminder[] = [];
  for (const lead of EXPIRY_LEAD_DAYS) {
    const [year, month, day] = addDays(expiry, -lead).split("-").map(Number) as [number, number, number];
    const at = localToInstant({ year, month, day, hour: REMINDER_HOUR, minute: 0 }, timeZone);
    if (at > now) planned.push({ key: `doc-expiry:${docId}:${expiry}:${lead}`, at });
  }
  if (planned.length === 0 && expiry >= todayInTimeZone(timeZone, new Date(now))) {
    planned.push({ key: `doc-expiry:${docId}:${expiry}:soon`, at: now + SOON_MS });
  }
  return planned;
}

/** Keeps the reminders for a document's expiry date in step with the date, using the ordinary reminders table. */
@Injectable()
export class DocumentExpiryService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async sync(userId: string, docId: string, title: string, expiry: string | null): Promise<void> {
    const timeZone = (await this.pool.query<{ timezone: string }>("SELECT timezone FROM users WHERE id = $1", [userId])).rows[0]!.timezone;
    const planned = expiry ? planExpiryReminders(docId, expiry, timeZone, Date.now()) : [];
    await withUserScope(this.pool, userId, async (c) => {
      await c.query(
        `UPDATE reminders SET status = 'cancelled', next_fire_at = NULL, version = version + 1
          WHERE user_id = $1 AND status = 'active' AND dedupe_key LIKE $2 AND dedupe_key <> ALL($3::text[])`,
        [userId, `doc-expiry:${docId}:%`, planned.map((p) => p.key)],
      );
      for (const p of planned) {
        const label = `${title} expires on ${expiry}`;
        // A reminder cancelled earlier (date changed away and back) is re-armed; one that already fired stays fired.
        await c.query(
          `INSERT INTO reminders (user_id, title, scheduled_at, timezone, next_fire_at, dedupe_key)
           VALUES ($1, $2, $3, $4, $3, $5)
           ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO UPDATE
             SET status = 'active', title = EXCLUDED.title, scheduled_at = EXCLUDED.scheduled_at, next_fire_at = EXCLUDED.next_fire_at, version = reminders.version + 1
           WHERE reminders.status = 'cancelled'`,
          [userId, label.slice(0, 200), new Date(p.at), timeZone, p.key],
        );
      }
    });
  }
}
