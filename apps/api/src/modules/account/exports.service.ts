import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { ExportJob } from "@munshi/contracts";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { waIdentity } from "../../common/security/wa-identity";
import { withUserScope } from "../../common/database/tx";
import { StorageService } from "../../common/storage/storage.module";

const EXPORT_TTL_DAYS = 7;

/** Tables exported as-is (their user_id is the owner). Columns that are internal or sensitive are stripped. */
const TABLES: { name: string; table: string; strip: string[] }[] = [
  { name: "categories", table: "categories", strip: [] },
  { name: "transactions", table: "transactions", strip: ["dedupe_key"] },
  { name: "transaction_items", table: "transaction_items", strip: [] },
  { name: "receipts", table: "receipts", strip: ["storage_key"] },
  { name: "notes", table: "notes", strip: ["search", "dedupe_key"] },
  { name: "tasks", table: "tasks", strip: ["dedupe_key"] },
  { name: "reminders", table: "reminders", strip: ["dedupe_key"] },
  { name: "reminder_deliveries", table: "reminder_deliveries", strip: [] },
  { name: "budgets", table: "budgets", strip: [] },
  { name: "savings_goals", table: "savings_goals", strip: [] },
  { name: "savings_contributions", table: "savings_contributions", strip: [] },
  { name: "consents", table: "user_consents", strip: [] },
  { name: "messages_received", table: "inbound_messages", strip: ["media_storage_key", "media_id"] },
  { name: "activity_log", table: "audit_logs", strip: [] },
];

const toJob = (r: { id: string; status: ExportJob["status"]; created_at: Date; expires_at: Date | null }): ExportJob => ({
  id: r.id,
  status: r.status,
  created_at: r.created_at.toISOString(),
  expires_at: r.expires_at?.toISOString() ?? null,
});

@Injectable()
export class ExportsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly storage: StorageService,
  ) {}

  /** Builds a complete JSON copy of the user's data. Receipt images stay available through the dashboard. */
  async create(userId: string): Promise<ExportJob> {
    const created = (await this.pool.query<{ id: string }>("INSERT INTO exports (user_id, format, status) VALUES ($1, 'json', 'queued') RETURNING id", [userId])).rows[0]!;
    try {
      const bundle = await this.build(userId);
      const key = `${userId}/exports/${created.id}.json`;
      await this.storage.put(key, Buffer.from(JSON.stringify(bundle, null, 2)));
      await this.pool.query("UPDATE exports SET status = 'ready', storage_key = $2, expires_at = now() + make_interval(days => $3) WHERE id = $1", [created.id, key, EXPORT_TTL_DAYS]);
      await this.pool.query("INSERT INTO audit_logs (user_id, actor_type, action, entity_type, entity_id) VALUES ($1, 'user', 'export.created', 'export', $2)", [userId, created.id]);
    } catch (err) {
      await this.pool.query("UPDATE exports SET status = 'failed' WHERE id = $1", [created.id]);
      throw err;
    }
    return this.get(userId, created.id);
  }

  get(userId: string, id: string): Promise<ExportJob> {
    return withUserScope(this.pool, userId, async (c) => {
      const row = (
        await c.query<{ id: string; status: ExportJob["status"]; created_at: Date; expires_at: Date | null }>(
          "SELECT id, status, created_at, expires_at FROM exports WHERE id = $1 AND user_id = $2",
          [id, userId],
        )
      ).rows[0];
      if (!row) throw new NotFoundException();
      return toJob(row);
    });
  }

  async download(userId: string, id: string): Promise<Buffer> {
    const row = await withUserScope(this.pool, userId, async (c) =>
      (await c.query<{ storage_key: string | null }>("SELECT storage_key FROM exports WHERE id = $1 AND user_id = $2 AND status = 'ready' AND expires_at > now()", [id, userId])).rows[0],
    );
    if (!row?.storage_key) throw new NotFoundException();
    return this.storage.get(row.storage_key);
  }

  private async build(userId: string): Promise<Record<string, unknown>> {
    return withUserScope(this.pool, userId, async (c) => {
      const profile = (
        await c.query("SELECT id, email, name, timezone, default_currency, locale, created_at FROM users WHERE id = $1", [userId])
      ).rows[0];
      const whatsapp = (await c.query<{ phone_e164_enc: Buffer; status: string; verified_at: Date | null; last_inbound_at: Date | null }>("SELECT phone_e164_enc, status, verified_at, last_inbound_at FROM whatsapp_accounts WHERE user_id = $1", [userId])).rows.map(
        ({ phone_e164_enc, ...rest }) => ({ phone: `+${waIdentity().decrypt(phone_e164_enc)}`, ...rest }),
      );
      const data: Record<string, unknown> = { exported_at: new Date().toISOString(), profile, whatsapp_accounts: whatsapp };
      for (const t of TABLES) {
        const strip = t.strip.map((col) => ` - '${col}'`).join("");
        // Table and column names come from the constant list above, never from input.
        const { rows } = await c.query<{ rows: unknown[] }>(`SELECT COALESCE(jsonb_agg(to_jsonb(t)${strip}), '[]'::jsonb) AS rows FROM ${t.table} t WHERE t.user_id = $1`, [userId]);
        data[t.name] = rows[0]!.rows;
      }
      return data;
    });
  }
}
