import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

export { Pool } from "pg";
export type { PoolClient } from "pg";

export function createPool(connectionString: string): Pool {
  return new Pool({ connectionString, max: 10 });
}

export function createDb(pool: Pool) {
  return drizzle(pool);
}

export type Db = ReturnType<typeof createDb>;
