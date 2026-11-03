import { createPool } from "@munshi/db";
import { waIdentity } from "../common/security/wa-identity";
import { env } from "../config/env";

/** Development fixture for smoke and load tests: marks a WhatsApp number as verified for a user. Usage: link-wa <userId> <waId> [stale]  ("stale" puts the last inbound message 3 days back, outside the 24h window) [stale]  ("stale" puts the last inbound message 3 days back, outside the 24h window) */
async function main() {
  const [userId, waId, mode] = process.argv.slice(2);
  if (!userId || !waId) throw new Error("usage: link-wa <userId> <waId>");
  if (env.NODE_ENV === "production") throw new Error("refusing to run in production");
  const id = waIdentity();
  const pool = createPool(env.DATABASE_URL);
  try {
    await pool.query(
      `INSERT INTO whatsapp_accounts (user_id, phone_hash, phone_e164_enc, status, verified_at, last_inbound_at)
       VALUES ($1, $2, $3, 'verified', now(), CASE WHEN $4 THEN now() - interval '3 days' ELSE now() END)
       ON CONFLICT (phone_hash) DO UPDATE SET user_id = EXCLUDED.user_id, status = 'verified', last_inbound_at = EXCLUDED.last_inbound_at`,
      [userId, id.hash(waId), id.encrypt(waId), mode === "stale"],
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
