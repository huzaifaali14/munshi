import { createPool } from "@munshi/db";
import { waIdentity } from "../common/security/wa-identity";
import { env } from "../config/env";

/**
 * One-off, idempotent: moves plaintext WhatsApp numbers into the blind index + encrypted columns.
 * Run after migration 0014 and before 0015, which drops the plaintext columns.
 */
async function main() {
  const id = waIdentity();
  const pool = createPool(env.DATABASE_URL);
  try {
    const accounts = await pool.query<{ id: string; wa_id: string }>("SELECT id, wa_id FROM whatsapp_accounts WHERE wa_id IS NOT NULL");
    for (const a of accounts.rows) {
      await pool.query("UPDATE whatsapp_accounts SET phone_hash = $2, phone_e164_enc = $3, wa_id = NULL WHERE id = $1", [a.id, id.hash(a.wa_id), id.encrypt(a.wa_id)]);
    }

    const inbound = await pool.query<{ id: string; wa_id: string }>("SELECT id, wa_id FROM inbound_messages WHERE wa_id IS NOT NULL");
    for (const m of inbound.rows) {
      await pool.query("UPDATE inbound_messages SET wa_hash = $2, wa_enc = $3, wa_id = NULL WHERE id = $1", [m.id, id.hash(m.wa_id), id.encrypt(m.wa_id)]);
    }

    const outbound = await pool.query<{ id: string; recipient_wa_id: string }>("SELECT id, recipient_wa_id FROM outbound_messages WHERE recipient_wa_id IS NOT NULL");
    for (const o of outbound.rows) {
      await pool.query("UPDATE outbound_messages SET recipient_hash = $2, recipient_wa_id = NULL WHERE id = $1", [o.id, id.hash(o.recipient_wa_id)]);
    }
    console.log(`backfilled ${accounts.rowCount} accounts, ${inbound.rowCount} inbound, ${outbound.rowCount} outbound`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
