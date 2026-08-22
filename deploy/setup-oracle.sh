#!/usr/bin/env bash
# Oracle Cloud Always Free — Ubuntu 22.04+ bootstrap for Remote-Control-Server.
# Run as a sudo-capable user on the VM:
#   curl -fsSL ... | bash   OR   bash deploy/setup-oracle.sh
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/rc-server}"
APP_USER="${APP_USER:-rc}"
REPO_URL="${REPO_URL:-}"
DOMAIN="${DOMAIN:-}"

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Re-run with sudo: sudo bash $0"
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl ca-certificates gnupg build-essential git ufw rsync

# Node.js 20
if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | cut -d. -f1 | tr -d v)" -lt 20 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi

node -v
npm -v

# App user + directory
id -u "$APP_USER" >/dev/null 2>&1 || useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin "$APP_USER"
mkdir -p "$APP_DIR" "$APP_DIR/data" "$APP_DIR/secrets"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

if [[ -f "$REPO_ROOT/package.json" ]]; then
  echo "Using local repo at $REPO_ROOT"
  rsync -a --delete \
    --exclude node_modules \
    --exclude dist \
    --exclude data \
    --exclude .env \
    --exclude secrets \
    "$REPO_ROOT"/ "$APP_DIR"/
elif [[ -n "$REPO_URL" ]]; then
  if [[ -d "$APP_DIR/.git" ]]; then
    git -C "$APP_DIR" pull --ff-only
  else
    git clone "$REPO_URL" "$APP_DIR"
  fi
else
  echo "No local package.json next to deploy/ and REPO_URL unset."
  echo "Either copy this repo onto the VM, or: REPO_URL=https://... sudo -E bash $0"
  exit 1
fi

cd "$APP_DIR"
if [[ ! -f .env ]]; then
  cp deploy/env.production.example .env
  # random JWT
  SECRET="$(openssl rand -hex 32)"
  sed -i "s/^JWT_SECRET=.*/JWT_SECRET=$SECRET/" .env
  echo "Wrote $APP_DIR/.env (JWT_SECRET generated)"
fi

npm ci
npm run build
mkdir -p data
chown -R "$APP_USER:$APP_USER" "$APP_DIR"

install -m 644 "$APP_DIR/deploy/rc-server.service" /etc/systemd/system/rc-server.service
systemctl daemon-reload
systemctl enable --now rc-server

# Firewall
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable || true

# Caddy (optional when DOMAIN set)
if [[ -n "$DOMAIN" ]]; then
  if ! command -v caddy >/dev/null 2>&1; then
    apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list
    apt-get update -y
    apt-get install -y caddy
  fi
  sed "s/rc.example.com/$DOMAIN/g" "$APP_DIR/deploy/Caddyfile" > /etc/caddy/Caddyfile
  systemctl enable --now caddy
  systemctl reload caddy || systemctl restart caddy
  echo "HTTPS: https://$DOMAIN"
else
  echo "No DOMAIN set — open OCI ingress TCP 3000 for IP testing, or re-run with DOMAIN=rc.example.com"
fi

sleep 1
systemctl --no-pager --full status rc-server || true
curl -s -o /tmp/rc-reg.json -w "register_http=%{http_code}\n" \
  -X POST http://127.0.0.1:3000/hosts/register \
  -H 'Content-Type: application/json' \
  -d '{"name":"oci-smoke"}' || true
head -c 200 /tmp/rc-reg.json 2>/dev/null; echo

echo ""
echo "Done."
echo "  App dir:  $APP_DIR"
echo "  Service:  systemctl status rc-server"
echo "  Env:      $APP_DIR/.env"
echo "  Apps:     set Server URL to https://$DOMAIN  (or http://PUBLIC_IP:3000)"
