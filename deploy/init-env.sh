#!/usr/bin/env bash
# Creates deploy/.env.production from the template with fresh secrets. Refuses to overwrite an existing file,
# because regenerating PHONE_ENCRYPTION_KEY would make linked phone numbers unreadable.
#   ./deploy/init-env.sh munshi.example.com you@example.com
set -euo pipefail
cd "$(dirname "$0")"

domain="${1:?usage: init-env.sh <domain> <acme-email>}"
email="${2:?usage: init-env.sh <domain> <acme-email>}"
out=.env.production
[ -e "$out" ] && { echo "$out already exists; edit it instead." >&2; exit 1; }

pg_password="$(openssl rand -hex 24)"
umask 077
sed \
  -e "s|munshi\.example\.com|$domain|g" \
  -e "s|^ACME_EMAIL=.*|ACME_EMAIL=$email|" \
  -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$pg_password|" \
  -e "s|^DATABASE_URL=.*|DATABASE_URL=postgres://munshi:$pg_password@postgres:5432/munshi|" \
  -e "s|^WHATSAPP_VERIFY_TOKEN=.*|WHATSAPP_VERIFY_TOKEN=$(openssl rand -hex 16)|" \
  -e "s|^PHONE_ENCRYPTION_KEY=.*|PHONE_ENCRYPTION_KEY=$(openssl rand -base64 32)|" \
  -e "s|^PHONE_HASH_PEPPER=.*|PHONE_HASH_PEPPER=$(openssl rand -hex 32)|" \
  -e "s|^METRICS_TOKEN=.*|METRICS_TOKEN=$(openssl rand -hex 24)|" \
  .env.production.example > "$out"

echo "Wrote deploy/$out. Fill in GOOGLE_*, WHATSAPP_* and OPENAI_API_KEY, then copy the file somewhere safe."
