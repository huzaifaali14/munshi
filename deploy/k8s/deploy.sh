#!/usr/bin/env bash
# Deploys Munshi to a k3s node: builds the images for the node's CPU, streams them over SSH into k3s (no registry),
# applies the manifests and waits until https://<domain>/api/v1/health answers.
#   DEPLOY_SSH=ubuntu@1.2.3.4 DOMAIN=munshi.example.com ./deploy/k8s/deploy.sh
# Optional: SSH_KEY=<private key path>, PLATFORM=linux/arm64 (default linux/amd64),
#           ACME_EMAIL=<address for Let's Encrypt notices> (left out when unset).
# Run secrets.sh init once before the first deploy.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${DEPLOY_SSH:?set DEPLOY_SSH, e.g. ubuntu@1.2.3.4}" "${DOMAIN:?set DOMAIN}"
platform="${PLATFORM:-linux/amd64}"
ssh_opts=(-o BatchMode=yes)
[ -n "${SSH_KEY:-}" ] && ssh_opts+=(-i "$SSH_KEY")
remote() { ssh "${ssh_opts[@]}" "$DEPLOY_SSH" "$@"; }
kubectl() { remote sudo k3s kubectl "$@"; }

tag="$(git rev-parse --short=12 HEAD)"
# Uncommitted changes get a unique tag so the cluster never mistakes them for the clean commit.
[ -z "$(git status --porcelain -- apps packages pnpm-lock.yaml)" ] || tag="$tag-dirty-$(date +%s)"
echo "Deploying munshi $tag to $DOMAIN"

kubectl -n munshi get secret munshi-env >/dev/null 2>&1 || { echo "no munshi-env secret: run deploy/k8s/secrets.sh init first" >&2; exit 1; }

docker buildx build --platform "$platform" -f apps/api/Dockerfile -t "munshi-api:$tag" --load .
docker buildx build --platform "$platform" -f apps/web/Dockerfile --build-arg "NEXT_PUBLIC_API_URL=https://$DOMAIN/api/v1" -t "munshi-web:$tag" --load .
# The reader changes rarely and is large, so it is tagged by its own content and sent only when that changed.
reader_tag="$(cat apps/reader/Dockerfile apps/reader/requirements.txt apps/reader/*.py | shasum -a 256 | cut -c1-12)"
if ! remote "sudo k3s ctr -n k8s.io images ls -q | grep -q 'munshi-reader:$reader_tag\$'"; then
  docker buildx build --platform "$platform" -t "munshi-reader:$reader_tag" --load apps/reader
  docker save "munshi-reader:$reader_tag" | gzip -1 | remote 'gunzip | sudo k3s ctr -n k8s.io images import -'
fi
docker save "munshi-api:$tag" "munshi-web:$tag" | gzip -1 | remote 'gunzip | sudo k3s ctr -n k8s.io images import -'

if [ -n "${ACME_EMAIL:-}" ]; then acme=(-e "s|__ACME_EMAIL__|$ACME_EMAIL|g"); else acme=(-e "/__ACME_EMAIL__/d"); fi
sed "${acme[@]}" deploy/k8s/traefik-config.yaml | remote sudo k3s kubectl apply -f -
sed -e "s|__READER_TAG__|$reader_tag|g" deploy/k8s/voice-model.yaml | remote sudo k3s kubectl apply -f -
# Not fatal: without the model the reader still reads files, and voice notes use the fallback.
kubectl -n munshi wait --for=condition=complete "job/voice-model-$reader_tag" --timeout=900s || echo "voice model not downloaded yet" >&2
sed -e "s|__READER_TAG__|$reader_tag|g" -e "s|__TAG__|$tag|g" -e "s|__DOMAIN__|$DOMAIN|g" deploy/k8s/munshi.yaml | remote sudo k3s kubectl apply -f -
kubectl -n munshi rollout status deploy/api --timeout=300s
kubectl -n munshi rollout status deploy/web --timeout=180s
# The API works without the reader, so a slow start here does not fail the deploy.
kubectl -n munshi rollout status deploy/reader --timeout=400s || echo "reader is not ready yet" >&2

for _ in $(seq 1 30); do
  if curl -fsS -m 5 "https://$DOMAIN/api/v1/health" >/dev/null 2>&1; then
    # Images no running container uses (earlier versions) are removed from the node.
    remote 'sudo k3s crictl rmi --prune >/dev/null 2>&1 || true'
    echo "Healthy: https://$DOMAIN ($tag)"
    exit 0
  fi
  sleep 5
done
echo "Pods are up but https://$DOMAIN/api/v1/health does not answer yet (certificate or DNS?)." >&2
kubectl -n munshi get pods,ingress >&2
exit 1
