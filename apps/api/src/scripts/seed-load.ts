import { createHash, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createPool } from "@munshi/db";
import { waIdentity } from "../common/security/wa-identity";
import { env } from "../config/env";

/**
 * Development fixture for the load test: N users, each with a session, categories, a verified WhatsApp number and a year of history (800 transactions, 60 notes, 30 tasks).
 * Usage: load:seed <count> <output.json>. Refuses to run in production. Re-running adds a fresh batch.
 */
const TRANSACTIONS_PER_USER = 800;

async function main() {
  const [countArg, out] = process.argv.slice(2);
  const count = Number(countArg);
  if (!Number.isInteger(count) || count < 1 || !out) throw new Error("usage: load:seed <count> <output.json>");
  if (env.NODE_ENV === "production") throw new Error("refusing to run in production");
  const id = waIdentity();
  const pool = createPool(env.DATABASE_URL);
  const batch = Date.now().toString(36);
  const users: Array<{ id: string; token: string; wa: string }> = [];
  try {
    for (let i = 0; i < count; i++) {
      const user = (await pool.query<{ id: string }>("INSERT INTO users (google_sub, email, name) VALUES ($1, $2, $3) RETURNING id", [`load-${batch}-${i}`, `load-${batch}-${i}@example.test`, `Load ${i}`])).rows[0]!;
      const token = randomBytes(24).toString("hex");
      const wa = `9239${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}${i % 10}`;
      await pool.query("INSERT INTO auth_sessions (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '1 day')", [user.id, createHash("sha256").update(token).digest("hex")]);
      await pool.query(
        "INSERT INTO categories (user_id, name, kind, created_by) VALUES ($1, 'Groceries', 'expense', 'system'), ($1, 'Fuel', 'expense', 'system'), ($1, 'Other', 'expense', 'system'), ($1, 'Salary', 'income', 'system')",
        [user.id],
      );
      await pool.query("INSERT INTO whatsapp_accounts (user_id, phone_hash, phone_e164_enc, status, verified_at, last_inbound_at) VALUES ($1, $2, $3, 'verified', now(), now())", [user.id, id.hash(wa), id.encrypt(wa)]);
      // Enough history that list, summary and trend queries do real work rather than scanning empty tables.
      await pool.query(
        `INSERT INTO transactions (user_id, type, status, amount_minor, currency, occurred_on, counterparty, category_id, source)
         SELECT $1, CASE WHEN g % 20 = 0 THEN 'income' ELSE 'expense' END, 'posted', 50000 + (g * 7919) % 900000, 'PKR',
                current_date - (g % 360), 'Merchant ' || (g % 40), (SELECT id FROM categories WHERE user_id = $1 AND name = 'Groceries'), 'import'
           FROM generate_series(1, $2::int) g`,
        [user.id, TRANSACTIONS_PER_USER],
      );
      await pool.query("INSERT INTO notes (user_id, title, content) SELECT $1, 'Note ' || g, 'Load test note number ' || g || ' with some searchable words' FROM generate_series(1, 60) g", [user.id]);
      await pool.query("INSERT INTO tasks (user_id, title) SELECT $1, 'Task ' || g FROM generate_series(1, 30) g", [user.id]);
      users.push({ id: user.id, token, wa });
    }
  } finally {
    await pool.end();
  }
  writeFileSync(out, JSON.stringify({ users }, null, 2), { mode: 0o600 });
  console.log(`seeded ${users.length} users -> ${out}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
