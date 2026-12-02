#!/usr/bin/env bash
# One-time setup of a fresh Oracle Cloud Ubuntu (22.04/24.04, Arm or x86) server. Run as the default user:
#   sudo bash deploy/server-setup.sh
# Installs Docker from Docker's apt repository, opens ports 80/443 in the host firewall, adds swap,
# turns on automatic security updates and schedules the nightly backup.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "run with sudo" >&2; exit 1; }
repo_dir="$(cd "$(dirname "$0")/.." && pwd)"
app_user="${SUDO_USER:-ubuntu}"

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get -y upgrade
apt-get install -y ca-certificates curl git openssl unattended-upgrades iptables-persistent netfilter-persistent

# Oracle's Ubuntu images reject everything except SSH in iptables. Allow HTTP/HTTPS ahead of that REJECT rule.
# (The subnet's security list in the Oracle console must allow 80/443 too.)
for rule in "-p tcp --dport 80" "-p tcp --dport 443" "-p udp --dport 443"; do
  # shellcheck disable=SC2086
  iptables -C INPUT $rule -m state --state NEW -j ACCEPT 2>/dev/null || iptables -I INPUT 5 $rule -m state --state NEW -j ACCEPT
done
# Saved before Docker is installed, so Docker's own rules are not frozen into the saved set.
netfilter-persistent save

# Docker Engine + compose plugin from Docker's own repository.
if ! command -v docker >/dev/null; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" > /etc/apt/sources.list.d/docker.list
  apt-get update
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
usermod -aG docker "$app_user"
systemctl enable --now docker

# Swap gives builds and Postgres headroom on small shapes.
if ! swapon --show | grep -q .; then
  fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo "/swapfile none swap sw 0 0" >> /etc/fstab
fi

dpkg-reconfigure -f noninteractive unattended-upgrades

# Nightly backup at 03:15 server time; output goes to syslog.
cat > /etc/cron.d/munshi-backup <<EOF
15 3 * * * $app_user cd $repo_dir && ./deploy/backup.sh 2>&1 | logger -t munshi-backup
EOF
mkdir -p /var/backups/munshi && chown "$app_user" /var/backups/munshi

echo "Done. Log out and back in so '$app_user' can use docker, then run deploy/init-env.sh and deploy/deploy.sh."
