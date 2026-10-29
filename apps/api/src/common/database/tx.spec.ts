import assert from "node:assert/strict";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import dotenv from "dotenv";
import { Pool } from "pg";
import { withUserScope } from "./tx";

dotenv.config({ path: path.resolve(__dirname, "../../../../../.env") });

// Integration test: needs the migrated dev database (pnpm infra:up && pnpm db:migrate).
const url = process.env.DATABASE_URL;

describe("withUserScope (row-level security)", { skip: !url && "DATABASE_URL not set" }, () => {
  const pool = new Pool({ connectionString: url });
  const tag = `rls-${Date.now()}`;
  const ids: string[] = [];

  before(async () => {
    await pool.query("INSERT INTO currencies (code, exponent) VALUES ('PKR', 2) ON CONFLICT DO NOTHING");
    for (const n of ["a", "b"]) {
      const { rows } = await pool.query<{ id: string }>(
        "INSERT INTO users (google_sub, email) VALUES ($1, $2) RETURNING id",
        [`${tag}-${n}`, `${tag}-${n}@test.local`],
      );
      ids.push(rows[0]!.id);
      await pool.query(
        "INSERT INTO transactions (user_id, type, amount_minor, currency, occurred_on, source) VALUES ($1, 'expense', 100, 'PKR', current_date, 'manual')",
        [rows[0]!.id],
      );
    }
  });

  after(async () => {
    await pool.query("DELETE FROM users WHERE google_sub LIKE $1", [`${tag}-%`]);
    await pool.end();
  });

  it("only returns the scoped user's rows", async () => {
    const rows = await withUserScope(pool, ids[0]!, async (c) => (await c.query("SELECT user_id FROM transactions")).rows);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].user_id, ids[0]);
  });

  it("blocks writing rows for another user", async () => {
    await assert.rejects(
      withUserScope(pool, ids[0]!, (c) =>
        c.query(
          "INSERT INTO transactions (user_id, type, amount_minor, currency, occurred_on, source) VALUES ($1, 'expense', 1, 'PKR', current_date, 'manual')",
          [ids[1]],
        ),
      ),
      /row-level security/,
    );
  });

  it("cannot update or delete another user's rows", async () => {
    const res = await withUserScope(pool, ids[0]!, (c) => c.query("DELETE FROM transactions WHERE user_id = $1", [ids[1]]));
    assert.equal(res.rowCount, 0);
  });
});
