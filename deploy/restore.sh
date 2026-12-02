#!/usr/bin/env bash
# Restores a backup made by backup.sh, replacing ALL current data. Stops the app while it runs.
#   ./deploy/restore.sh /var/backups/munshi/db-<stamp>.dump [/var/backups/munshi/files-<stamp>.tar.gz]
set -euo pipefail
cd "$(dirname "$0")/.."
db_dump="${1:?usage: restore.sh <db-dump> [files-tar]}"
files_tar="${2:-}"
[ -f "$db_dump" ] || { echo "no such file: $db_dump" >&2; exit 1; }
compose() { docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.production "$@"; }

read -r -p "This replaces the production database${files_tar:+ and stored files}. Type RESTORE to continue: " answer
[ "$answer" = "RESTORE" ] || { echo "cancelled"; exit 1; }

compose stop caddy web api
compose exec -T postgres pg_restore -U munshi -d munshi --clean --if-exists --no-owner < "$db_dump"
if [ -n "$files_tar" ]; then
  # The API container owns the storage volume; unpack with the same image while the API is stopped.
  compose run --rm --no-deps -T --entrypoint sh api -c 'rm -rf /data/storage/* && tar -C /data -xzf -' < "$files_tar"
fi
compose up -d
echo "restored $(basename "$db_dump")${files_tar:+ and $(basename "$files_tar")}"
