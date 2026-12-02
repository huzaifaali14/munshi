#!/usr/bin/env bash
# Nightly backup (scheduled by server-setup.sh): a Postgres dump and the stored receipts/documents, kept locally
# for 14 days. If an rclone remote named "munshi-backup" is configured (e.g. Oracle Object Storage via its
# S3-compatible API), each backup is also copied there, so losing the server does not lose the data.
set -euo pipefail
cd "$(dirname "$0")/.."
dir="${BACKUP_DIR:-/var/backups/munshi}"
keep_days=14
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
compose() { docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.production "$@"; }

mkdir -p "$dir"
umask 077
compose exec -T postgres pg_dump -U munshi -d munshi --format=custom > "$dir/db-$stamp.dump"
compose exec -T api tar -C /data -czf - storage > "$dir/files-$stamp.tar.gz"
# A dump that cannot be listed is not a backup.
compose exec -T postgres pg_restore --list < "$dir/db-$stamp.dump" >/dev/null

find "$dir" -name 'db-*.dump' -mtime +"$keep_days" -delete
find "$dir" -name 'files-*.tar.gz' -mtime +"$keep_days" -delete

if command -v rclone >/dev/null && rclone listremotes | grep -qx 'munshi-backup:'; then
  rclone copy "$dir" munshi-backup:munshi-backups --include "*-$stamp.*"
  rclone delete munshi-backup:munshi-backups --min-age "${keep_days}d"
  echo "backup $stamp done (local + remote)"
else
  echo "backup $stamp done (local only: configure the 'munshi-backup' rclone remote for off-server copies)"
fi
