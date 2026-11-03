#!/usr/bin/env bash
# Proves a backup is restorable: restores it into a scratch database and compares it with the live one.
#   scripts/ops/restore-drill.sh <backup-dir>
# Never touches the live database; the scratch database is dropped at the end (and on failure).
# Env: PG_SERVICE, PGUSER, PGDATABASE (live db), BACKUP_PASSPHRASE (when the backup is encrypted).
set -euo pipefail
cd "$(dirname "$0")/../.."
DIR="${1:?usage: restore-drill.sh <backup-dir>}"
PG_SERVICE="${PG_SERVICE:-postgres}"; PGUSER="${PGUSER:-munshi}"; PGDATABASE="${PGDATABASE:-munshi}"
SCRATCH="restore_drill_$$"
psql_() { docker compose exec -T "$PG_SERVICE" psql -U "$PGUSER" -At "$@"; }
cleanup() { psql_ -d postgres -c "DROP DATABASE IF EXISTS $SCRATCH" >/dev/null 2>&1 || true; rm -rf "${WORK:-}"; }
trap cleanup EXIT
fail=0
check() { if [ "$2" = "$3" ]; then echo "PASS $1"; else echo "FAIL $1 (live=$2 restored=$3)"; fail=1; fi; }

WORK="$(mktemp -d)"
(cd "$DIR" && shasum -a 256 -c SHA256SUMS >/dev/null) && echo "PASS checksums match" || { echo "FAIL checksums"; exit 1; }

DUMP="$DIR/db.dump"; FILES="$DIR/files.tar.gz"
if [ -f "$DIR/db.dump.enc" ]; then
  openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSPHRASE -in "$DIR/db.dump.enc" -out "$WORK/db.dump"; DUMP="$WORK/db.dump"
  openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSPHRASE -in "$DIR/files.tar.gz.enc" -out "$WORK/files.tar.gz"; FILES="$WORK/files.tar.gz"
fi

psql_ -d postgres -c "CREATE DATABASE $SCRATCH" >/dev/null
docker compose exec -T "$PG_SERVICE" pg_restore -U "$PGUSER" -d "$SCRATCH" --no-owner --exit-on-error < "$DUMP"
echo "PASS pg_restore completed"

count() { psql_ -d "$1" -c "SELECT count(*) FROM $2"; }
for t in users transactions notes tasks reminders documents inbound_messages outbound_messages audit_logs; do
  check "rows in $t" "$(count "$PGDATABASE" $t)" "$(count "$SCRATCH" $t)"
done
check "applied migrations" "$(psql_ -d "$PGDATABASE" -c "SELECT count(*) FROM schema_migrations" 2>/dev/null || echo n/a)" "$(psql_ -d "$SCRATCH" -c "SELECT count(*) FROM schema_migrations" 2>/dev/null || echo n/a)"
RLS="SELECT count(*) FROM pg_class WHERE relrowsecurity AND relforcerowsecurity"
check "tables with forced row-level security" "$(psql_ -d "$PGDATABASE" -c "$RLS")" "$(psql_ -d "$SCRATCH" -c "$RLS")"
check "money still adds up (sum of amount_minor)" "$(psql_ -d "$PGDATABASE" -c "SELECT coalesce(sum(amount_minor),0) FROM transactions")" "$(psql_ -d "$SCRATCH" -c "SELECT coalesce(sum(amount_minor),0) FROM transactions")"

mkdir "$WORK/files" && tar -xzf "$FILES" -C "$WORK/files"
STORAGE_DIR="${STORAGE_DIR:-.data/storage}"
live_files=$(find "$STORAGE_DIR" -type f 2>/dev/null | wc -l | tr -d ' '); restored_files=$(find "$WORK/files" -type f | wc -l | tr -d ' ')
check "stored files" "$live_files" "$restored_files"
[ "$fail" = 0 ] && echo "RESTORE DRILL PASSED" || { echo "RESTORE DRILL FAILED"; exit 1; }
