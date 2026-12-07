import { ConflictException, Inject, Injectable, Logger, NotFoundException, OnApplicationShutdown, OnModuleInit } from "@nestjs/common";
import { formatMoney } from "@munshi/contracts";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { withUserScope } from "../../common/database/tx";
import { StorageService } from "../../common/storage/storage.module";
import { DocumentExpiryService } from "../documents/document-expiry.service";

export const TRASH_DAYS = 30;
/**
 * The trash started on this day. Records deleted before it count from here, so they get their full 30 days too
 * instead of being erased the moment this version runs.
 */
const TRASH_STARTED = "2026-12-08T00:00:00Z";
const SINCE = `greatest(deleted_at, '${TRASH_STARTED}'::timestamptz)`;
/** SQL: deleted, and still restorable. */
export const IN_TRASH = `deleted_at IS NOT NULL AND ${SINCE} > now() - make_interval(days => ${TRASH_DAYS})`;
const PAST_TRASH = `deleted_at IS NOT NULL AND ${SINCE} < now() - make_interval(days => ${TRASH_DAYS})`;
export const TRASH_KINDS = ["expense", "income", "note", "task", "document"] as const;
export type TrashKind = (typeof TRASH_KINDS)[number];

export interface TrashItem {
  kind: TrashKind;
  id: string;
  label: string;
  deleted_at: string;
  purge_after: string;
}

const PURGE_INTERVAL_MS = 6 * 3_600_000;
const TABLE: Record<TrashKind, string> = { expense: "transactions", income: "transactions", note: "notes", task: "tasks", document: "documents" };

/**
 * Deleted expenses, income, notes, tasks and documents stay restorable for TRASH_DAYS, then the rows (and stored files)
 * are removed for good. Cancelled reminders are not here: they are brought back by "undo" or set again.
 */
@Injectable()
export class TrashService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(TrashService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly storage: StorageService,
    private readonly expiry: DocumentExpiryService,
  ) {}

  onModuleInit() {
    const run = () => void this.purge().catch((e: Error) => this.log.error(`trash purge failed: ${e.message}`));
    this.timer = setInterval(run, PURGE_INTERVAL_MS);
    run();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async list(userId: string): Promise<TrashItem[]> {
    return withUserScope(this.pool, userId, async (c) =>
      (
        await c.query<{ kind: TrashKind; id: string; name: string | null; amount_minor: string | null; currency: string | null; deleted_at: Date }>(
          `SELECT * FROM (
             SELECT type AS kind, id, counterparty AS name, amount_minor, currency, deleted_at FROM transactions WHERE user_id = $1 AND ${IN_TRASH}
             UNION ALL SELECT 'note', id, coalesce(title, left(content, 80)), NULL, NULL, deleted_at FROM notes WHERE user_id = $1 AND ${IN_TRASH}
             UNION ALL SELECT 'task', id, title, NULL, NULL, deleted_at FROM tasks WHERE user_id = $1 AND ${IN_TRASH}
             UNION ALL SELECT 'document', id, coalesce(title, filename, 'Untitled'), NULL, NULL, deleted_at FROM documents WHERE user_id = $1 AND ${IN_TRASH}
           ) x ORDER BY deleted_at DESC LIMIT 200`,
          [userId],
        )
      ).rows.map((r) => ({
        kind: r.kind,
        id: r.id,
        label: [r.name ?? (r.kind === "income" ? "Income" : r.kind === "expense" ? "Expense" : "Untitled"), r.amount_minor ? formatMoney(Number(r.amount_minor), r.currency!) : null].filter(Boolean).join(" · "),
        deleted_at: r.deleted_at.toISOString(),
        purge_after: new Date(Math.max(r.deleted_at.getTime(), Date.parse(TRASH_STARTED)) + TRASH_DAYS * 86_400_000).toISOString(),
      })),
    );
  }

  /** Brings an item back. A reminder is re-armed only if its time is still ahead. */
  async restore(userId: string, kind: TrashKind | "reminder", id: string): Promise<void> {
    if (kind === "reminder") {
      const n = await withUserScope(this.pool, userId, async (c) =>
        (
          await c.query(
            `UPDATE reminders SET status = 'active', next_fire_at = scheduled_at, version = version + 1
              WHERE id = $1 AND user_id = $2 AND status = 'cancelled' AND scheduled_at > now()`,
            [id, userId],
          )
        ).rowCount,
      );
      if (!n) throw new ConflictException("That reminder's time has passed. Set it again with a new time.");
      return;
    }
    const doc = await withUserScope(this.pool, userId, async (c) => {
      const typeCheck = kind === "expense" || kind === "income" ? `AND type = '${kind}'` : "";
      try {
        const res = await c.query<{ title: string | null; expiry_date: string | null }>(
          `UPDATE ${TABLE[kind]} SET deleted_at = NULL${kind === "document" ? "" : ", version = version + 1"}
            WHERE id = $1 AND user_id = $2 ${typeCheck} AND ${IN_TRASH}
          RETURNING ${kind === "document" ? "coalesce(title, filename) AS title, to_char(expiry_date, 'YYYY-MM-DD') AS expiry_date" : "NULL AS title, NULL AS expiry_date"}`,
          [id, userId],
        );
        if (!res.rowCount) throw new NotFoundException();
        await c.query("INSERT INTO audit_logs (user_id, actor_type, action, entity_type, entity_id) VALUES ($1, 'user', $2, $3, $4)", [userId, `${kind}.restored`, kind === "income" || kind === "expense" ? "transaction" : kind, id]);
        return res.rows[0]!;
      } catch (err) {
        // The same file was saved again after this one was deleted.
        if ((err as { code?: string }).code === "23505") throw new ConflictException("The same file is already in your documents.");
        throw err;
      }
    });
    if (kind === "document" && doc.expiry_date) await this.expiry.sync(userId, id, doc.title ?? "Document", doc.expiry_date);
  }

  /** Removes for good what has been in the trash longer than TRASH_DAYS. Files go first so a failure leaves the rows to retry. */
  async purge(): Promise<number> {
    const old = PAST_TRASH;
    const files = await this.pool.query<{ key: string }>(
      `SELECT storage_key AS key FROM documents WHERE ${old}
       UNION SELECT r.storage_key FROM receipts r JOIN transactions t ON t.id = r.transaction_id WHERE ${old.replace(/deleted_at/g, "t.deleted_at")}`,
    );
    for (const f of files.rows) await this.storage.delete(f.key);
    let removed = 0;
    removed += (await this.pool.query(`DELETE FROM documents WHERE ${old}`)).rowCount ?? 0;
    await this.pool.query(`DELETE FROM receipts WHERE transaction_id IN (SELECT id FROM transactions WHERE ${old})`);
    await this.pool.query(`UPDATE transactions SET refund_of_id = NULL WHERE refund_of_id IN (SELECT id FROM transactions WHERE ${old})`);
    removed += (await this.pool.query(`DELETE FROM transactions WHERE ${old}`)).rowCount ?? 0;
    removed += (await this.pool.query(`DELETE FROM notes WHERE ${old}`)).rowCount ?? 0;
    removed += (await this.pool.query(`DELETE FROM tasks WHERE ${old}`)).rowCount ?? 0;
    if (removed) this.log.log(`trash: removed ${removed} item(s) older than ${TRASH_DAYS} days`);
    return removed;
  }
}
