import { Inject, Injectable, Logger, NotFoundException, OnApplicationShutdown, OnModuleInit, UnprocessableEntityException } from "@nestjs/common";
import { CURRENCY_EXPONENTS, type Recurring, type RecurringCreate } from "@munshi/contracts";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { withUserScope } from "../../common/database/tx";
import { localToInstant, todayInTimeZone } from "../../common/time";
import { nextOccurrence } from "../organizer/recurrence";
import { TransactionsService } from "./transactions.service";

const TICK_MS = 10 * 60_000;
/** After a long outage, post at most this many missed occurrences and skip the rest rather than flood the ledger. */
const MAX_CATCH_UP = 12;

interface Template {
  type: "income" | "expense";
  label: string;
  amount_minor: number;
  currency: string;
  category: string | null;
}

interface Row {
  id: string;
  template: Template;
  rrule: string;
  timezone: string;
  next_run_on: string;
  anchor_on: string;
  active: boolean;
}

const noonOf = (date: string, timeZone: string) => {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  return localToInstant({ year, month, day, hour: 12, minute: 0 }, timeZone);
};

/** Next calendar date after `after` on the schedule anchored at `anchor`. Noon avoids DST edge cases. */
export function nextRunOn(rrule: string, anchor: string, timeZone: string, after: string): string | null {
  const next = nextOccurrence(rrule, noonOf(anchor, timeZone), timeZone, noonOf(after, timeZone));
  return next == null ? null : todayInTimeZone(timeZone, new Date(next));
}

const toDto = (r: Row & { next_run_on: string }): Recurring => ({
  id: r.id,
  type: r.template.type,
  label: r.template.label,
  amount_minor: r.template.amount_minor,
  currency: r.template.currency,
  category: r.template.category,
  rrule: r.rrule,
  next_run_on: r.next_run_on,
  active: r.active,
});

const COLUMNS = "id, template, rrule, timezone, to_char(next_run_on, 'YYYY-MM-DD') AS next_run_on, to_char(anchor_on, 'YYYY-MM-DD') AS anchor_on, active";

/**
 * Standing income and expenses (salary, rent). A worker posts each occurrence as a normal transaction with
 * source 'recurring'. Each occurrence has its own idempotency key, so a crash or a second instance cannot post it twice.
 */
@Injectable()
export class RecurringService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(RecurringService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly transactions: TransactionsService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    void this.tick();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async list(userId: string): Promise<Recurring[]> {
    return withUserScope(this.pool, userId, async (c) =>
      (await c.query<Row>(`SELECT ${COLUMNS} FROM recurring_transactions WHERE user_id = $1 AND deleted_at IS NULL ORDER BY created_at`, [userId])).rows.map(toDto),
    );
  }

  async create(userId: string, input: RecurringCreate): Promise<Recurring> {
    if (!(input.currency in CURRENCY_EXPONENTS)) throw new UnprocessableEntityException("Unsupported currency");
    const timezone = (await this.pool.query<{ timezone: string }>("SELECT timezone FROM users WHERE id = $1", [userId])).rows[0]!.timezone;
    const template: Template = { type: input.type, label: input.label, amount_minor: input.amount_minor, currency: input.currency, category: input.category ?? null };
    return withUserScope(this.pool, userId, async (c) =>
      toDto(
        (
          await c.query<Row>(
            `INSERT INTO recurring_transactions (user_id, template, rrule, timezone, next_run_on, anchor_on)
             VALUES ($1, $2, $3, $4, $5, $5) RETURNING ${COLUMNS}`,
            [userId, JSON.stringify(template), input.rrule, timezone, input.start_on],
          )
        ).rows[0]!,
      ),
    );
  }

  async setActive(userId: string, id: string, active: boolean): Promise<Recurring> {
    return withUserScope(this.pool, userId, async (c) => {
      const row = (await c.query<Row>(`UPDATE recurring_transactions SET active = $3 WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL RETURNING ${COLUMNS}`, [id, userId, active])).rows[0];
      if (!row) throw new NotFoundException();
      return toDto(row);
    });
  }

  async remove(userId: string, id: string): Promise<void> {
    const n = await withUserScope(this.pool, userId, async (c) =>
      (await c.query("UPDATE recurring_transactions SET deleted_at = now(), active = false WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL", [id, userId])).rowCount,
    );
    if (!n) throw new NotFoundException();
  }

  /** Posts everything due. Returns the number of transactions created (or already present). */
  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let posted = 0;
    try {
      // next_run_on is a user-local date; one day of slack covers every time zone, exact checks happen per row below.
      const ids = (
        await this.pool.query<{ id: string }>("SELECT id FROM recurring_transactions WHERE active AND deleted_at IS NULL AND next_run_on <= current_date + 1 ORDER BY next_run_on LIMIT 200")
      ).rows;
      for (const { id } of ids) posted += await this.runOne(id).catch((err: Error) => (this.log.error(`recurring ${id} failed: ${err.message}`), 0));
    } finally {
      this.running = false;
    }
    return posted;
  }

  private async runOne(id: string): Promise<number> {
    const client = await this.pool.connect();
    let posted = 0;
    try {
      await client.query("BEGIN");
      const row = (
        await client.query<Row & { user_id: string }>(
          `SELECT user_id, ${COLUMNS} FROM recurring_transactions WHERE id = $1 AND active AND deleted_at IS NULL FOR UPDATE SKIP LOCKED`,
          [id],
        )
      ).rows[0];
      if (!row) {
        await client.query("ROLLBACK");
        return 0;
      }
      const today = todayInTimeZone(row.timezone);
      let due: string | null = row.next_run_on;
      let count = 0;
      while (due && due <= today && count < MAX_CATCH_UP) {
        const t = row.template;
        const key = `recurring:${row.id}:${due}`;
        if (t.type === "income") {
          await this.transactions.create(row.user_id, "income", { source: t.label, received_on: due, amount_minor: t.amount_minor, currency: t.currency, category: t.category }, key, "recurring");
        } else {
          await this.transactions.create(row.user_id, "expense", { merchant: t.label, transaction_date: due, amount_minor: t.amount_minor, currency: t.currency, category: t.category }, key, "recurring");
        }
        posted++;
        count++;
        due = nextRunOn(row.rrule, row.anchor_on, row.timezone, due);
      }
      // Still behind after the cap: skip ahead to the first occurrence after today.
      while (due && due <= today) due = nextRunOn(row.rrule, row.anchor_on, row.timezone, due);
      if (due) await client.query("UPDATE recurring_transactions SET next_run_on = $2 WHERE id = $1", [id, due]);
      else await client.query("UPDATE recurring_transactions SET active = false WHERE id = $1", [id]);
      await client.query("COMMIT");
      return posted;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
}
