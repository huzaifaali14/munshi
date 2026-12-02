#!/usr/bin/env bash
# Builds and (re)starts the production stack on the server from a git ref, then checks that it answers.
#   ./deploy/deploy.sh                 # deploy what is checked out
#   ./deploy/deploy.sh origin/main     # fetch and deploy that ref
# Migrations run automatically (the migrate service) before the new API starts.
set -euo pipefail
cd "$(dirname "$0")/.."
env_file=deploy/.env.production
[ -f "$env_file" ] || { echo "missing $env_file (run deploy/init-env.sh first)" >&2; exit 1; }

if [ $# -gt 0 ]; then
  git fetch --prune origin
  git checkout --force --detach "$1"
  # Continue with the script from the ref just checked out, not the copy bash is already reading.
  exec deploy/deploy.sh
fi
echo "Deploying $(git rev-parse --short HEAD): $(git log -1 --format=%s)"

compose() { docker compose -f deploy/docker-compose.prod.yml --env-file "$env_file" "$@"; }
compose build --pull
compose up -d --remove-orphans
docker image prune -f >/dev/null

domain="$(grep -E '^DOMAIN=' "$env_file" | cut -d= -f2-)"
for _ in $(seq 1 30); do
  if curl -fsS "https://$domain/api/v1/health" >/dev/null 2>&1; then
    echo "Healthy: https://$domain"
    exit 0
  fi
  sleep 4
done
echo "Not healthy after 2 minutes. Recent logs:" >&2
compose ps >&2
compose logs --tail 40 migrate api caddy >&2
exit 1
