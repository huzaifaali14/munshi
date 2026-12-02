# Munshi on k3s (current production server)

Production runs on a single-node k3s cluster (Oracle VM, Ubuntu 24.04, x86). Everything Munshi needs is in the
`munshi` namespace; k3s's bundled Traefik handles HTTPS (Let's Encrypt) and routing.

| File | What it does |
|---|---|
| `munshi.yaml` | Postgres and Redis (StatefulSets with volumes), API (one replica; migrations run in an init container first), dashboard, routing (`/api/*` to the API, the rest to the dashboard, HTTP redirects to HTTPS), nightly backup CronJob. |
| `traefik-config.yaml` | Adds the Let's Encrypt resolver to k3s's Traefik and keeps visitors' real IPs (`externalTrafficPolicy: Local`). Delete the object to restore Traefik's defaults. |
| `secrets.sh` | Creates and reloads the settings file `/etc/munshi/env` on the server (root only) as the Secret `munshi-env`. |
| `deploy.sh` | Builds both images for the server's CPU on your machine, streams them over SSH into k3s (no registry), applies the manifests, waits for `https://<domain>/api/v1/health`. |

All commands run from the repository root on your own machine; set these once per terminal:

```bash
export DEPLOY_SSH=ubuntu@80.225.252.2 SSH_KEY=~/Documents/oracle-ssh-2/ssh-key-2026-10-29.key DOMAIN=80-225-252-2.sslip.io
```

## Deploy a new version

```bash
./deploy/k8s/deploy.sh
```

The image tag is the git commit (plus `-dirty-<time>` for uncommitted changes), so every deploy is traceable.

## Change settings (API keys, Google, WhatsApp)

```bash
ssh -i "$SSH_KEY" "$DEPLOY_SSH" sudo nano /etc/munshi/env    # edit, then save
./deploy/k8s/secrets.sh apply                                 # reload and restart the app
```

Fill `OPENAI_API_KEY` and set `AI_PROVIDER=openai` together. Keep a copy of `/etc/munshi/env` in your password
manager: `PHONE_ENCRYPTION_KEY` and `PHONE_HASH_PEPPER` must never change once numbers are linked.

Google Cloud Console → OAuth client: JavaScript origin `https://<domain>`, redirect URI
`https://<domain>/api/v1/auth/google/callback`. Meta → WhatsApp → Configuration: callback URL
`https://<domain>/api/v1/webhooks/whatsapp`, verify token `WHATSAPP_VERIFY_TOKEN` from the env file.

## Using a real domain

Point an `A` record at the server's IP. In `/etc/munshi/env` change `DOMAIN`, `WEB_ORIGIN` and
`GOOGLE_REDIRECT_URI`, run `./deploy/k8s/secrets.sh apply`, then `DOMAIN=<new> ./deploy/k8s/deploy.sh` (the
dashboard image embeds the API address). Traefik obtains the new certificate on the first request.

## Day to day

```bash
k() { ssh -i "$SSH_KEY" "$DEPLOY_SSH" sudo k3s kubectl -n munshi "$@"; }
k get pods                                   # what is running
k logs -f deploy/api                         # API logs (also deploy/web, statefulset/postgres)
k rollout restart deploy/api                 # restart the API
k create job --from=cronjob/backup backup-now   # backup now; files land in /var/backups/munshi on the server
```

Restore (replaces all data; the app is stopped meanwhile):

```bash
k scale deploy/api deploy/web --replicas=0
ssh -i "$SSH_KEY" "$DEPLOY_SSH" "sudo cat /var/backups/munshi/db-<stamp>.dump" \
  | k exec -i statefulset/postgres -- pg_restore -U munshi -d munshi --clean --if-exists --no-owner
k scale deploy/api deploy/web --replicas=1
```

Backups stay on the server's disk (14 days). Copying them off the server (e.g. Oracle Object Storage with rclone
on the host) is still to be set up.
