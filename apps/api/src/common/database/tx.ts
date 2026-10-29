import type { Pool, PoolClient } from "@munshi/db";

/**
 * Runs `fn` in a transaction under the RLS-enforced `munshi_app` role with `app.user_id` set.
 * All user-scoped reads and writes should go through this.
 */
export async function withUserScope<T>(
  pool: Pool,
  userId: string,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE munshi_app");
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/** Plain system transaction (bypasses RLS). Use for webhook ingestion, workers and auth. */
export async function withTransaction<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Serializes work per user (messages must be handled in order: a correction depends on the
 * record created just before it). Session-level advisory lock held on a dedicated connection.
 */
export async function withUserLock<T>(pool: Pool, userId: string, fn: () => Promise<T>): Promise<T> {
  const client = await pool.connect();
  const key = `user:${userId}`;
  try {
    await client.query("SELECT pg_advisory_lock(hashtextextended($1, 0))", [key]);
    return await fn();
  } finally {
    await client.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [key]).catch(() => undefined);
    client.release();
  }
}
