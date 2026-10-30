import { createHash } from "node:crypto";
import { Inject, Injectable, Logger, OnApplicationShutdown, OnModuleInit } from "@nestjs/common";
import type { Pool } from "@munshi/db";
import { PG_POOL } from "../../common/database/database.module";
import { withTransaction } from "../../common/database/tx";
import { StorageService } from "../../common/storage/storage.module";
import { env } from "../../config/env";

const PURGE_INTERVAL_MS = 6 * 3_600_000;

/**
 * Deletion happens in two steps. Requesting it immediately ends access (sessions, WhatsApp link, reminders)
 * and keeps the data for ACCOUNT_RETENTION_DAYS. The purge then removes every row (foreign keys cascade) and
 * every stored file. Backups, provider-held data and queue payloads age out per the documented retention policy.
 */
@Injectable()
export class AccountService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(AccountService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly storage: StorageService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.purgeDue().catch((e) => this.log.error(`purge failed: ${e.message}`)), PURGE_INTERVAL_MS);
    void this.purgeDue().catch((e) => this.log.error(`purge failed: ${e.message}`));
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  async requestDeletion(userId: string): Promise<{ purge_after: string }> {
    return withTransaction(this.pool, async (c) => {
      await c.query("UPDATE users SET deleted_at = COALESCE(deleted_at, now()), updated_at = now() WHERE id = $1", [userId]);
      await c.query("UPDATE auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
      await c.query("UPDATE whatsapp_accounts SET status = 'revoked' WHERE user_id = $1 AND status <> 'revoked'", [userId]);
      await c.query("UPDATE user_consents SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
      await c.query("UPDATE reminders SET status = 'cancelled', next_fire_at = NULL WHERE user_id = $1 AND status = 'active'", [userId]);
      await c.query("UPDATE pending_actions SET status = 'cancelled' WHERE user_id = $1 AND status = 'open'", [userId]);
      await c.query("INSERT INTO audit_logs (user_id, actor_type, action, entity_type, entity_id) VALUES ($1, 'user', 'account.deletion_requested', 'user', $1)", [userId]);
      const { rows } = await c.query<{ purge_after: Date }>("SELECT deleted_at + make_interval(days => $2) AS purge_after FROM users WHERE id = $1", [userId, env.ACCOUNT_RETENTION_DAYS]);
      return { purge_after: rows[0]!.purge_after.toISOString() };
    });
  }

  /** Purges accounts past retention and expired exports. Safe to run repeatedly and from several instances. */
  async purgeDue(): Promise<{ users: number; exports: number }> {
    const expired = await this.pool.query<{ id: string; storage_key: string | null }>("SELECT id, storage_key FROM exports WHERE expires_at < now()");
    for (const e of expired.rows) {
      if (e.storage_key) await this.storage.delete(e.storage_key).catch(() => undefined);
      await this.pool.query("DELETE FROM exports WHERE id = $1", [e.id]);
    }

    const due = await this.pool.query<{ id: string }>(
      "SELECT id FROM users WHERE deleted_at IS NOT NULL AND deleted_at <= now() - make_interval(days => $1) LIMIT 20",
      [env.ACCOUNT_RETENTION_DAYS],
    );
    for (const { id } of due.rows) await this.purgeUser(id);
    return { users: due.rowCount ?? 0, exports: expired.rowCount ?? 0 };
  }

  private async purgeUser(userId: string): Promise<void> {
    const files = await this.pool.query<{ key: string }>(
      `SELECT storage_key AS key FROM receipts WHERE user_id = $1
       UNION SELECT storage_key FROM documents WHERE user_id = $1
       UNION SELECT storage_key FROM exports WHERE user_id = $1 AND storage_key IS NOT NULL
       UNION SELECT media_storage_key FROM inbound_messages WHERE user_id = $1 AND media_storage_key IS NOT NULL`,
      [userId],
    );
    // Files first: if a delete fails we keep the rows (and so the pointers) and retry on the next run.
    for (const f of files.rows) await this.storage.delete(f.key);
    await this.pool.query("DELETE FROM users WHERE id = $1", [userId]);
    // The log keeps proof of the purge without keeping the identity.
    await this.pool.query(
      "INSERT INTO audit_logs (user_id, actor_type, action, entity_type, metadata) VALUES (NULL, 'system', 'account.purged', 'user', $1)",
      [JSON.stringify({ user_ref: createHash("sha256").update(userId).digest("hex").slice(0, 16), files: files.rowCount ?? 0 })],
    );
    this.log.log(`purged account ${createHash("sha256").update(userId).digest("hex").slice(0, 8)}`);
  }
}
