#!/usr/bin/env bash
# Production settings for the k3s deployment. The file lives only on the server (/etc/munshi/env, root, 0600) and is
# loaded into the Kubernetes Secret "munshi-env".
#   DEPLOY_SSH=ubuntu@1.2.3.4 ./deploy/k8s/secrets.sh init munshi.example.com
#       creates /etc/munshi/env with fresh secrets (refuses if it exists) and loads it
#   DEPLOY_SSH=ubuntu@1.2.3.4 ./deploy/k8s/secrets.sh apply
#       after editing the file on the server (sudo nano /etc/munshi/env): reloads it and restarts the app
# Optional: SSH_KEY=<private key path>.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${DEPLOY_SSH:?set DEPLOY_SSH, e.g. ubuntu@1.2.3.4}"
ssh_opts=(-o BatchMode=yes)
[ -n "${SSH_KEY:-}" ] && ssh_opts+=(-i "$SSH_KEY")
remote() { ssh "${ssh_opts[@]}" "$DEPLOY_SSH" "$@"; }

load() {
  remote 'set -e
    sudo k3s kubectl create namespace munshi --dry-run=client -o yaml | sudo k3s kubectl apply -f - >/dev/null
    sudo k3s kubectl -n munshi create secret generic munshi-env --from-env-file=/etc/munshi/env --dry-run=client -o yaml \
      | sudo k3s kubectl apply -f -
    for d in api web; do
      sudo k3s kubectl -n munshi get deploy "$d" >/dev/null 2>&1 && sudo k3s kubectl -n munshi rollout restart deploy "$d"
    done; true'
}

case "${1:-}" in
  init)
    domain="${2:?usage: secrets.sh init <domain>}"
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' EXIT
    ./deploy/init-env.sh "$domain" "" "$tmp/env" >/dev/null
    # Written only if absent: new keys would make already-linked phone numbers unreadable.
    remote 'sudo sh -c "umask 077; mkdir -p /etc/munshi; [ ! -e /etc/munshi/env ] || exit 3; cat > /etc/munshi/env"' < "$tmp/env" \
      || { echo "/etc/munshi/env already exists on the server; edit it there and run: secrets.sh apply" >&2; exit 1; }
    load
    echo "Created /etc/munshi/env on the server. Fill GOOGLE_*, WHATSAPP_*, OPENAI_API_KEY there, then run: secrets.sh apply"
    ;;
  apply)
    load
    ;;
  *)
    sed -n '2,9p' "$0" >&2
    exit 1
    ;;
esac
