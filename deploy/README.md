# Deploying Munshi to an Oracle Cloud free server

> The current production server already runs k3s, so Munshi is deployed there with the Kubernetes setup in
> [`k8s/`](k8s/README.md). This guide covers the docker compose alternative for a plain server.

Everything runs on one always-on virtual machine with docker compose: Postgres, Redis, the API (with its
schedulers and queue worker), the dashboard, and Caddy for HTTPS. One domain serves both: `/api/*` goes to the
API, everything else to the dashboard.

| File | What it does |
|---|---|
| `docker-compose.prod.yml` | The stack. Only Caddy publishes ports (80/443). Migrations run before the API starts. |
| `Caddyfile` | HTTPS certificate (Let's Encrypt, automatic), routing, security headers. |
| `.env.production.example` | Every production setting. `init-env.sh` turns it into `.env.production`. |
| `server-setup.sh` | One-time server setup: Docker, firewall, swap, security updates, nightly backup. |
| `deploy.sh` | Build and restart from a git ref, then check `https://<domain>/api/v1/health`. |
| `backup.sh` / `restore.sh` | Nightly Postgres dump + stored files (14 days), optional off-server copy; restore. |
| `../.github/workflows/deploy.yml` | Deploys over SSH after CI passes on `main`, or on demand. |

Costs: the server, disk and backups stay inside Oracle's Always Free limits. The only purchase is a domain
(about $10/year).

## 1. Things to have ready

- A domain, e.g. from Cloudflare Registrar or Namecheap. Below, `munshi.example.com` stands for it.
- An Oracle Cloud account (cloud.oracle.com/free). A card is needed for verification. **The home region cannot
  be changed later**: pick one close to your users (e.g. UAE East, Dubai, or Saudi Arabia West, Jeddah).
- Optional but recommended: upgrade the account to *Pay As You Go*. Usage inside the Always Free limits stays
  free, and Oracle no longer reclaims "idle" free servers. Add a budget alert (Billing → Budgets, e.g. $1)
  so any accidental paid usage is caught at once.

## 2. Create the server

1. Compute → Instances → Create instance.
2. Image: **Canonical Ubuntu 24.04**. Shape: **VM.Standard.A1.Flex** (Ampere, Arm), **2 OCPU, 12 GB**. Stay at
   or under what the Always Free page in your console shows; Oracle reportedly reduced it in 2026.
3. Networking: create or pick a VCN with a public subnet and a public IPv4 address.
4. SSH keys: upload your public key (or download the generated private key and keep it safe).
5. Boot volume: 100 GB is fine (200 GB in total is free).
6. Create. If it fails with *Out of capacity*, try another availability domain or retry later.

Then open the web ports: Networking → Virtual cloud networks → your VCN → the subnet's security list →
Add ingress rules: source `0.0.0.0/0`, TCP port `80`; TCP port `443`; UDP port `443`.

Optional: Networking → IP management → convert the instance's public IP to a *reserved* IP, so it never
changes if the server is stopped and started.

## 3. Point the domain at it

Add an `A` record: `munshi.example.com` → the server's public IP. On Cloudflare, keep the cloud **grey (DNS
only)** so Caddy can get its certificate directly. Check with `dig +short munshi.example.com` before going on.

## 4. Install and start

```bash
ssh ubuntu@<server-ip>
sudo mkdir -p /opt/munshi && sudo chown ubuntu: /opt/munshi
git clone https://github.com/huzaifaali14/munshi.git /opt/munshi
cd /opt/munshi
sudo bash deploy/server-setup.sh
exit                       # log out and back in so the docker group applies
```

```bash
ssh ubuntu@<server-ip>
cd /opt/munshi
./deploy/init-env.sh munshi.example.com you@example.com
nano deploy/.env.production      # fill GOOGLE_*, WHATSAPP_*, OPENAI_API_KEY (use fresh keys, not ones shared in chat)
./deploy/deploy.sh origin/feat/scaffold-monorepo    # later: origin/main
```

The first build takes several minutes. It ends with `Healthy: https://munshi.example.com`.

**Copy `deploy/.env.production` into your password manager now.** `PHONE_ENCRYPTION_KEY` and
`PHONE_HASH_PEPPER` must never change once numbers are linked; without them linked numbers cannot be read.

## 5. Connect Google and WhatsApp

Google Cloud Console → APIs & Services → Credentials → your OAuth client:
- Authorized JavaScript origin: `https://munshi.example.com`
- Authorized redirect URI: `https://munshi.example.com/api/v1/auth/google/callback`
- OAuth consent screen: add the domain. While the app is in *Testing*, only listed test users can sign in;
  publishing to everyone needs Google's verification (privacy policy and terms pages on the domain).

Meta developer console → your app → WhatsApp → Configuration:
- Callback URL: `https://munshi.example.com/api/v1/webhooks/whatsapp`
- Verify token: `WHATSAPP_VERIFY_TOKEN` from `.env.production`. Then subscribe to the `messages` field.
- For production use a permanent System User access token, not the 24-hour test token.

After editing `.env.production`, apply it with `./deploy/deploy.sh`.

## 6. Automatic deploys from GitHub (optional)

On your computer:

```bash
ssh-keygen -t ed25519 -f munshi-deploy -N "" -C github-deploy
ssh-copy-id -i munshi-deploy.pub ubuntu@<server-ip>
ssh-keyscan -t ed25519 <server-ip>
```

GitHub → repository → Settings → Secrets and variables → Actions → New repository secret:
`DEPLOY_HOST` (server IP or domain), `DEPLOY_USER` (`ubuntu`), `DEPLOY_SSH_KEY` (contents of `munshi-deploy`),
`DEPLOY_KNOWN_HOSTS` (the `ssh-keyscan` line). Delete the local private key afterwards.

From then on every push to `main` that passes CI deploys that exact commit. Actions → Deploy → *Run workflow*
deploys any branch by hand.

## 7. Off-server backups (recommended)

Backups run nightly at 03:15 into `/var/backups/munshi` on the server. To also keep them off the server:

1. Oracle console → Storage → Buckets → create a private bucket `munshi-backups`.
2. Profile → *Customer secret keys* → generate a key (an S3-compatible access key and secret).
3. On the server: `sudo apt install -y rclone && rclone config` → new remote named **`munshi-backup`**,
   type `s3`, provider `Other`, the key and secret from step 2, endpoint
   `https://<namespace>.compat.objectstorage.<region>.oraclecloud.com` (namespace is on the bucket page).
4. Test: `./deploy/backup.sh` should end with `done (local + remote)`.

## Day to day

```bash
cd /opt/munshi
alias dc='docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.production'
dc ps                                  # what is running
dc logs -f --tail 100 api              # API logs (also web, caddy, postgres)
dc restart api                         # restart one service
./deploy/deploy.sh origin/main         # update to the latest main
./deploy/backup.sh                     # backup now
./deploy/restore.sh /var/backups/munshi/db-<stamp>.dump /var/backups/munshi/files-<stamp>.tar.gz
```

Limits of this setup: one server, so it is down while the server is; receipts and documents live on the
server's disk (backed up nightly). When usage grows, the same images run on a managed host with S3 storage.
