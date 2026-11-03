#!/usr/bin/env bash
# Logical backup of Postgres plus the file store, with a checksum manifest.
#   scripts/ops/backup.sh [output-dir]
# Env: PG_SERVICE (compose service, default postgres), PGUSER/PGDATABASE, STORAGE_DIR (default .data/storage),
#      BACKUP_PASSPHRASE (if set, the dump and files archive are encrypted with AES-256).
# On a managed database use its own snapshots + PITR instead of the pg_dump step; the file-store step still applies.
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT="${1:-backups/$(date -u +%Y%m%dT%H%M%SZ)}"
PG_SERVICE="${PG_SERVICE:-postgres}"; PGUSER="${PGUSER:-munshi}"; PGDATABASE="${PGDATABASE:-munshi}"
STORAGE_DIR="${STORAGE_DIR:-.data/storage}"
mkdir -p "$OUT"

docker compose exec -T "$PG_SERVICE" pg_dump -U "$PGUSER" -d "$PGDATABASE" --format=custom --no-owner > "$OUT/db.dump"
if [ -d "$STORAGE_DIR" ]; then tar -C "$STORAGE_DIR" -czf "$OUT/files.tar.gz" .; else tar -czf "$OUT/files.tar.gz" -T /dev/null; fi

if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
  for f in db.dump files.tar.gz; do
    openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_PASSPHRASE -in "$OUT/$f" -out "$OUT/$f.enc"
    rm "$OUT/$f"
  done
fi
(cd "$OUT" && shasum -a 256 db.dump* files.tar.gz* > SHA256SUMS)
echo "backup written to $OUT"
