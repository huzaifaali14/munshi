import { ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import type { Reminder, ReminderCreate, ReminderInboxItem, ReminderListQuery, ReminderUpdate } from "@munshi/contracts";
import type { Pool, PoolClient } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { withUserScope } from "../../common/database/tx";
import { isValidTimeZone } from "../../common/time";
import { parseRule } from "./recurrence";

interface Row {
  id: string;
  task_id: string | null;
  title: string;
  scheduled_at: Date;
  timezone: string;
  recurrence_rule: string | null;
  next_fire_at: Date | null;
  last_fired_at: Date | null;
  status: Reminder["status"];
  version: number;
}

const COLUMNS = "id, task_id, title, scheduled_at, timezone, recurrence_rule, next_fire_at, last_fired_at, status, version";
const PAST_GRACE_MS = 60_000;

const toReminder = (r: Row): Reminder => ({
  id: r.id,
  task_id: r.task_id,
  title: r.title,
  scheduled_at: r.scheduled_at.toISOString(),
  timezone: r.timezone,
  recurrence_rule: r.recurrence_rule,
  next_fire_at: r.next_fire_at?.toISOString() ?? null,
  last_fired_at: r.last_fired_at?.toISOString() ?? null,
  status: r.status,
  version: r.version,
});

function validate(input: { timezone?: string; recurrence_rule?: string | null; scheduled_at?: string }) {
  if (input.timezone && !isValidTimeZone(input.timezone)) throw new UnprocessableEntityException("Unknown time zone");
  if (input.recurrence_rule && !parseRule(input.recurrence_rule)) {
    throw new UnprocessableEntityException("Unsupported recurrence rule (use FREQ=DAILY|WEEKLY|MONTHLY|YEARLY and optional INTERVAL)");
  }
  if (input.scheduled_at && Date.parse(input.scheduled_at) < Date.now() - PAST_GRACE_MS) {
    throw new UnprocessableEntityException("Reminder time is in the past");
  }
}

@Injectable()
export class RemindersService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  list(userId: string, q: ReminderListQuery): Promise<Reminder[]> {
    return withUserScope(this.pool, userId, async (c) =>
      (
        await c.query<Row>(
          `SELECT ${COLUMNS} FROM reminders WHERE user_id = $1 AND ($2::text IS NULL OR status = $2)
            ORDER BY (status = 'active') DESC, COALESCE(next_fire_at, scheduled_at) LIMIT $3`,
          [userId, q.status ?? null, q.limit],
        )
      ).rows.map(toReminder),
    );
  }

  /** Shared with the message orchestrator. */
  create(userId: string, input: ReminderCreate, dedupeKey?: string): Promise<Reminder> {
    validate(input);
    return withUserScope(this.pool, userId, async (c) => {
      if (input.task_id) {
        const task = await c.query("SELECT 1 FROM tasks WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL", [input.task_id, userId]);
        if (!task.rowCount) throw new UnprocessableEntityException("Unknown task");
      }
      const { rows } = await c.query<Row>(
        `INSERT INTO reminders (user_id, task_id, title, scheduled_at, timezone, recurrence_rule, next_fire_at, dedupe_key)
         VALUES ($1, $2, $3, $4, COALESCE($5, (SELECT timezone FROM users WHERE id = $1)), $6, $4, $7)
         ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING RETURNING ${COLUMNS}`,
        [userId, input.task_id ?? null, input.title, input.scheduled_at, input.timezone ?? null, input.recurrence_rule ?? null, dedupeKey ?? null],
      );
      if (!rows[0]) {
        return toReminder((await c.query<Row>(`SELECT ${COLUMNS} FROM reminders WHERE user_id = $1 AND dedupe_key = $2`, [userId, dedupeKey])).rows[0]!);
      }
      await this.audit(c, userId, "reminder.created", rows[0].id);
      return toReminder(rows[0]);
    });
  }

  update(userId: string, id: string, input: ReminderUpdate): Promise<Reminder> {
    validate(input);
    return withUserScope(this.pool, userId, async (c) => {
      const current = (await c.query<Row>(`SELECT ${COLUMNS} FROM reminders WHERE id = $1 AND user_id = $2 FOR UPDATE`, [id, userId])).rows[0];
      if (!current) throw new NotFoundException();
      if (current.version !== input.version) throw new ConflictException({ message: "Record was modified", current_version: current.version });
      if (current.status === "cancelled") throw new ConflictException("Reminder was cancelled");

      const sets: string[] = [];
      const params: unknown[] = [];
      const set = (sql: string, value: unknown) => {
        params.push(value);
        sets.push(sql.replace("?", `$${params.length}`));
      };
      if (input.title !== undefined) set("title = ?", input.title);
      if (input.timezone !== undefined) set("timezone = ?", input.timezone);
      if (input.recurrence_rule !== undefined) set("recurrence_rule = ?", input.recurrence_rule);
      if (input.scheduled_at !== undefined) {
        // Rescheduling re-arms the reminder, including one that already fired.
        set("scheduled_at = ?", input.scheduled_at);
        set("next_fire_at = ?", input.scheduled_at);
        sets.push("status = 'active'");
      }
      if (sets.length === 0) return toReminder(current);

      params.push(id, userId);
      const { rows } = await c.query<Row>(
        `UPDATE reminders SET ${sets.join(", ")}, version = version + 1 WHERE id = $${params.length - 1} AND user_id = $${params.length} RETURNING ${COLUMNS}`,
        params,
      );
      await this.audit(c, userId, "reminder.updated", id);
      return toReminder(rows[0]!);
    });
  }

  async cancel(userId: string, id: string): Promise<void> {
    await withUserScope(this.pool, userId, async (c) => {
      const res = await c.query(
        "UPDATE reminders SET status = 'cancelled', next_fire_at = NULL, version = version + 1 WHERE id = $1 AND user_id = $2 AND status <> 'cancelled'",
        [id, userId],
      );
      if (!res.rowCount) throw new NotFoundException();
      await this.audit(c, userId, "reminder.cancelled", id);
    });
  }

  inbox(userId: string): Promise<ReminderInboxItem[]> {
    return withUserScope(this.pool, userId, async (c) =>
      (
        await c.query<{ id: string; reminder_id: string; title: string; fire_at: Date }>(
          `SELECT d.id, d.reminder_id, r.title, d.fire_at
             FROM reminder_deliveries d JOIN reminders r ON r.id = d.reminder_id
            WHERE d.user_id = $1 AND d.channel = 'dashboard' AND d.acknowledged_at IS NULL
            ORDER BY d.fire_at DESC LIMIT 50`,
          [userId],
        )
      ).rows.map((r) => ({ id: r.id, reminder_id: r.reminder_id, title: r.title, fire_at: r.fire_at.toISOString() })),
    );
  }

  async dismiss(userId: string, deliveryId: string): Promise<void> {
    await withUserScope(this.pool, userId, async (c) => {
      const res = await c.query(
        "UPDATE reminder_deliveries SET acknowledged_at = now() WHERE id = $1 AND user_id = $2 AND channel = 'dashboard' AND acknowledged_at IS NULL",
        [deliveryId, userId],
      );
      if (!res.rowCount) throw new NotFoundException();
    });
  }

  private async audit(c: PoolClient, userId: string, action: string, id: string): Promise<void> {
    await c.query("INSERT INTO audit_logs (user_id, actor_type, action, entity_type, entity_id) VALUES ($1, 'user', $2, 'reminder', $3)", [userId, action, id]);
  }
}
