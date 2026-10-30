import { createHash } from "node:crypto";
import { ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import type {
  Category,
  Expense,
  ExpenseCreate,
  ExpenseDetail,
  ExpenseUpdate,
  Income,
  IncomeCreate,
  IncomeUpdate,
  TransactionListQuery,
} from "@munshi/contracts";
import type { Pool, PoolClient } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { withUserScope } from "../../common/database/tx";
import { StorageService } from "../../common/storage/storage.module";

export type TxType = "expense" | "income";

interface Row {
  id: string;
  status: Expense["status"];
  amount_minor: string;
  currency: string;
  occurred_on: string;
  counterparty: string | null;
  category_id: string | null;
  category_name: string | null;
  payment_method: string | null;
  payment_status: Expense["payment_status"];
  source: string;
  metadata: { review_reasons?: string[] };
  receipt_id: string | null;
  version: number;
  created_at: Date;
}

const SELECT = `
  SELECT t.id, t.status, t.amount_minor, t.currency, to_char(t.occurred_on, 'YYYY-MM-DD') AS occurred_on,
         t.counterparty, t.category_id, c.name AS category_name, t.payment_method, t.payment_status,
         t.source, t.metadata, r.id AS receipt_id, t.version, t.created_at
    FROM transactions t
    LEFT JOIN categories c ON c.id = t.category_id
    LEFT JOIN LATERAL (SELECT id FROM receipts WHERE transaction_id = t.id ORDER BY created_at LIMIT 1) r ON true`;

/** Column values the API may change. Names come from this list, never from the request. */
interface Patch {
  counterparty?: string;
  occurred_on?: string;
  amount_minor?: number;
  currency?: string;
  payment_method?: string | null;
  payment_status?: Expense["payment_status"];
  category?: { id?: string | null; name?: string | null };
}

const toExpense = (r: Row): Expense => ({
  id: r.id,
  merchant: r.counterparty,
  transaction_date: r.occurred_on,
  amount_minor: Number(r.amount_minor),
  currency: r.currency,
  category: r.category_id ? { id: r.category_id, name: r.category_name! } : null,
  payment_method: r.payment_method,
  payment_status: r.payment_status,
  status: r.status,
  source: r.source,
  review_reasons: r.metadata?.review_reasons ?? [],
  receipt_id: r.receipt_id,
  version: r.version,
  created_at: r.created_at.toISOString(),
});

const toIncome = (r: Row): Income => ({
  id: r.id,
  source: r.counterparty,
  received_on: r.occurred_on,
  amount_minor: Number(r.amount_minor),
  currency: r.currency,
  category: r.category_id ? { id: r.category_id, name: r.category_name! } : null,
  status: r.status,
  version: r.version,
  created_at: r.created_at.toISOString(),
});

const encodeCursor = (date: string, id: string) => Buffer.from(JSON.stringify([date, id])).toString("base64url");

function decodeCursor(cursor: string): [string, string] {
  try {
    const [d, id] = JSON.parse(Buffer.from(cursor, "base64url").toString()) as [string, string];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !/^[0-9a-f-]{36}$/.test(id)) throw new Error();
    return [d, id];
  } catch {
    throw new UnprocessableEntityException("Invalid cursor");
  }
}

function toPatch(type: TxType, input: Record<string, unknown>): Patch {
  const patch: Patch = {};
  const nameKey = type === "expense" ? "merchant" : "source";
  const dateKey = type === "expense" ? "transaction_date" : "received_on";
  if (input[nameKey] !== undefined) patch.counterparty = input[nameKey] as string;
  if (input[dateKey] !== undefined) patch.occurred_on = input[dateKey] as string;
  if (input.amount_minor !== undefined) patch.amount_minor = input.amount_minor as number;
  if (input.currency !== undefined) patch.currency = input.currency as string;
  if (input.payment_method !== undefined) patch.payment_method = input.payment_method as string | null;
  if (input.payment_status !== undefined) patch.payment_status = input.payment_status as Expense["payment_status"];
  if (input.category_id !== undefined || input.category !== undefined) {
    patch.category = { id: input.category_id as string | null | undefined, name: input.category as string | null | undefined };
  }
  return patch;
}

@Injectable()
export class TransactionsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly storage: StorageService,
  ) {}

  // ---------- reads ----------

  async list(userId: string, type: TxType, q: TransactionListQuery) {
    const where = ["t.user_id = $1", "t.type = $2", "t.deleted_at IS NULL"];
    const params: unknown[] = [userId, type];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replace("?", `$${params.length}`));
    };
    if (q.from) add("t.occurred_on >= ?", q.from);
    if (q.to) add("t.occurred_on <= ?", q.to);
    if (q.status) add("t.status = ?", q.status);
    if (q.category_id) add("t.category_id = ?", q.category_id);
    if (q.currency) add("t.currency = ?", q.currency);
    if (q.q) add("t.counterparty ILIKE ?", `%${q.q.replace(/[%_\\]/g, "\\$&")}%`);
    if (q.cursor) {
      const [d, id] = decodeCursor(q.cursor);
      params.push(d, id);
      where.push(`(t.occurred_on, t.id) < ($${params.length - 1}::date, $${params.length}::uuid)`);
    }
    params.push(q.limit + 1);

    const rows = await withUserScope(this.pool, userId, async (c) =>
      (await c.query<Row>(`${SELECT} WHERE ${where.join(" AND ")} ORDER BY t.occurred_on DESC, t.id DESC LIMIT $${params.length}`, params)).rows,
    );
    const page = rows.slice(0, q.limit);
    const last = page[page.length - 1];
    return {
      items: page.map((r): Expense | Income => (type === "expense" ? toExpense(r) : toIncome(r))),
      next_cursor: rows.length > q.limit && last ? encodeCursor(last.occurred_on, last.id) : null,
    };
  }

  async getExpense(userId: string, id: string): Promise<ExpenseDetail> {
    return withUserScope(this.pool, userId, async (c) => {
      const row = await this.findRow(c, userId, "expense", id);
      const items = await c.query<{ description: string; quantity: string; unit_price_minor: string | null; total_minor: string }>(
        "SELECT description, quantity, unit_price_minor, total_minor FROM transaction_items WHERE transaction_id = $1 ORDER BY id",
        [id],
      );
      return {
        ...toExpense(row),
        items: items.rows.map((i) => ({
          description: i.description,
          quantity: Number(i.quantity),
          unit_price_minor: i.unit_price_minor == null ? null : Number(i.unit_price_minor),
          total_minor: Number(i.total_minor),
        })),
      };
    });
  }

  async getIncome(userId: string, id: string): Promise<Income> {
    return withUserScope(this.pool, userId, async (c) => toIncome(await this.findRow(c, userId, "income", id)));
  }

  async categories(userId: string, kind?: TxType): Promise<Category[]> {
    return withUserScope(this.pool, userId, async (c) =>
      (
        await c.query<Category>(
          "SELECT id, name, kind FROM categories WHERE user_id = $1 AND archived_at IS NULL AND ($2::text IS NULL OR kind = $2) ORDER BY name",
          [userId, kind ?? null],
        )
      ).rows,
    );
  }

  /** Receipt images are only readable through this authorized path; there are no public URLs. */
  async receiptFile(userId: string, id: string): Promise<{ bytes: Buffer; mime: string }> {
    const row = await withUserScope(this.pool, userId, async (c) =>
      (await c.query<{ storage_key: string; mime_type: string }>("SELECT storage_key, mime_type FROM receipts WHERE id = $1 AND user_id = $2", [id, userId])).rows[0],
    );
    if (!row) throw new NotFoundException();
    return { bytes: await this.storage.get(row.storage_key), mime: row.mime_type };
  }

  // ---------- writes ----------

  async create(
    userId: string,
    type: TxType,
    input: ExpenseCreate | IncomeCreate,
    idempotencyKey?: string,
    source: "manual" | "whatsapp" | "recurring" = "manual",
  ): Promise<Expense | Income> {
    const patch = toPatch(type, input as Record<string, unknown>);
    const requestHash = createHash("sha256").update(JSON.stringify([type, input])).digest("hex");
    const map = type === "expense" ? toExpense : toIncome;

    return withUserScope(this.pool, userId, async (c) => {
      if (idempotencyKey) {
        const prior = (await c.query<{ request_hash: string; response_json: Expense | Income }>(
          "SELECT request_hash, response_json FROM idempotency_keys WHERE user_id = $1 AND key = $2",
          [userId, idempotencyKey],
        )).rows[0];
        if (prior) {
          if (prior.request_hash !== requestHash) throw new UnprocessableEntityException("Idempotency-Key was used with a different request");
          return prior.response_json;
        }
      }

      await this.assertCurrency(c, patch.currency!);
      const categoryId = await this.resolveCategory(c, userId, type, patch.category);
      const dedupeKey = idempotencyKey ? `idem:${idempotencyKey}` : null;

      const inserted = await c.query<{ id: string }>(
        `INSERT INTO transactions (user_id, type, status, amount_minor, currency, occurred_on, counterparty, category_id,
                                   payment_method, payment_status, source, dedupe_key)
         VALUES ($1, $2, 'posted', $3, $4, $5, $6, $7, $8, $9, $11, $10)
         ON CONFLICT (user_id, dedupe_key) DO NOTHING RETURNING id`,
        [userId, type, patch.amount_minor, patch.currency, patch.occurred_on, patch.counterparty, categoryId ?? null, patch.payment_method ?? null, patch.payment_status ?? null, dedupeKey, source],
      );
      // Concurrent retry with the same key: return the record the first request created.
      const id = inserted.rows[0]?.id ?? (await c.query<{ id: string }>("SELECT id FROM transactions WHERE user_id = $1 AND dedupe_key = $2", [userId, dedupeKey])).rows[0]!.id;
      const result = map(await this.findRow(c, userId, type, id));

      if (inserted.rows[0]) await this.audit(c, userId, `${type}.created`, id, { source });
      if (idempotencyKey) {
        await c.query(
          "INSERT INTO idempotency_keys (user_id, key, request_hash, response_json) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING",
          [userId, idempotencyKey, requestHash, JSON.stringify(result)],
        );
      }
      return result;
    });
  }

  async update(userId: string, type: TxType, id: string, input: ExpenseUpdate | IncomeUpdate): Promise<Expense | Income> {
    const { version, ...fields } = input;
    const patch = toPatch(type, fields as Record<string, unknown>);
    const map = type === "expense" ? toExpense : toIncome;

    return withUserScope(this.pool, userId, async (c) => {
      const current = (await c.query<Row>(`${SELECT} WHERE t.id = $1 AND t.user_id = $2 AND t.type = $3 AND t.deleted_at IS NULL FOR UPDATE OF t`, [id, userId, type])).rows[0];
      if (!current) throw new NotFoundException();
      if (current.version !== version) throw new ConflictException({ message: "Record was modified", current_version: current.version });

      if (patch.currency) await this.assertCurrency(c, patch.currency);
      const categoryId = await this.resolveCategory(c, userId, type, patch.category);

      const sets: string[] = [];
      const params: unknown[] = [];
      const changes: Record<string, [unknown, unknown]> = {};
      const set = (column: string, value: unknown, before: unknown) => {
        if (String(value ?? null) === String(before ?? null)) return;
        params.push(value ?? null);
        sets.push(`${column} = $${params.length}`);
        changes[column] = [before ?? null, value ?? null];
      };
      if (patch.counterparty !== undefined) set("counterparty", patch.counterparty, current.counterparty);
      if (patch.occurred_on !== undefined) set("occurred_on", patch.occurred_on, current.occurred_on);
      if (patch.amount_minor !== undefined) set("amount_minor", patch.amount_minor, Number(current.amount_minor));
      if (patch.currency !== undefined) set("currency", patch.currency, current.currency);
      if (patch.payment_method !== undefined) set("payment_method", patch.payment_method, current.payment_method);
      if (patch.payment_status !== undefined) set("payment_status", patch.payment_status, current.payment_status);
      if (categoryId !== undefined) set("category_id", categoryId, current.category_id);

      if (sets.length > 0) {
        params.push(id, userId);
        await c.query(`UPDATE transactions SET ${sets.join(", ")}, version = version + 1, updated_at = now() WHERE id = $${params.length - 1} AND user_id = $${params.length}`, params);
        await this.audit(c, userId, `${type}.updated`, id, { changes });
      }
      return map(await this.findRow(c, userId, type, id));
    });
  }

  async remove(userId: string, type: TxType, id: string): Promise<void> {
    await withUserScope(this.pool, userId, async (c) => {
      const res = await c.query(
        "UPDATE transactions SET deleted_at = now(), version = version + 1, updated_at = now() WHERE id = $1 AND user_id = $2 AND type = $3 AND deleted_at IS NULL",
        [id, userId, type],
      );
      if (!res.rowCount) throw new NotFoundException();
      await this.audit(c, userId, `${type}.deleted`, id, {});
    });
  }

  /** Accepts an extraction that was saved as pending_review. */
  async confirm(userId: string, id: string): Promise<Expense> {
    return withUserScope(this.pool, userId, async (c) => {
      const res = await c.query(
        "UPDATE transactions SET status = 'posted', version = version + 1, updated_at = now() WHERE id = $1 AND user_id = $2 AND type = 'expense' AND deleted_at IS NULL AND status = 'pending_review'",
        [id, userId],
      );
      if (!res.rowCount) {
        await this.findRow(c, userId, "expense", id); // 404 if it does not exist
        throw new ConflictException("Expense is not pending review");
      }
      await c.query("UPDATE receipts SET review_status = 'confirmed' WHERE transaction_id = $1 AND user_id = $2", [id, userId]);
      await this.audit(c, userId, "expense.confirmed", id, {});
      return toExpense(await this.findRow(c, userId, "expense", id));
    });
  }

  // ---------- helpers ----------

  private async findRow(c: PoolClient, userId: string, type: TxType, id: string): Promise<Row> {
    const row = (await c.query<Row>(`${SELECT} WHERE t.id = $1 AND t.user_id = $2 AND t.type = $3 AND t.deleted_at IS NULL`, [id, userId, type])).rows[0];
    if (!row) throw new NotFoundException();
    return row;
  }

  private async assertCurrency(c: PoolClient, code: string): Promise<void> {
    const found = await c.query("SELECT 1 FROM currencies WHERE code = $1", [code]);
    if (!found.rowCount) throw new UnprocessableEntityException(`Unsupported currency ${code}`);
  }

  /** undefined = leave unchanged, null = clear, string = the user's category id. */
  private async resolveCategory(c: PoolClient, userId: string, kind: TxType, ref?: Patch["category"]): Promise<string | null | undefined> {
    if (!ref) return undefined;
    if (ref.id === null || (ref.id === undefined && ref.name === null)) return null;
    const { rows } = await c.query<{ id: string }>(
      ref.id
        ? "SELECT id FROM categories WHERE id = $1 AND user_id = $2 AND kind = $3 AND archived_at IS NULL"
        : "SELECT id FROM categories WHERE lower(name) = lower($1) AND user_id = $2 AND kind = $3 AND archived_at IS NULL",
      [ref.id ?? ref.name, userId, kind],
    );
    if (!rows[0]) throw new UnprocessableEntityException("Unknown category");
    return rows[0].id;
  }

  private async audit(c: PoolClient, userId: string, action: string, entityId: string, metadata: object): Promise<void> {
    await c.query(
      "INSERT INTO audit_logs (user_id, actor_type, action, entity_type, entity_id, metadata) VALUES ($1, 'user', $2, 'transaction', $3, $4)",
      [userId, action, entityId, JSON.stringify(metadata)],
    );
  }
}
