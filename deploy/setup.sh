#!/usr/bin/env bash
# One-time setup on a fresh Ubuntu/Debian VPS. Run from the repo root as root (or with sudo):
#     sudo ACME_EMAIL=you@example.com ./deploy/setup.sh
# Without DOMAIN it uses a free hostname built from the server's public IP (e.g. 203-0-113-5.sslip.io),
# so no domain purchase is needed. To use your own domain later: DOMAIN=connect.example.com ...
# Safe to re-run: existing secrets in .env are kept.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd)

if [ -z "${DOMAIN:-}" ]; then
  DOMAIN=$(grep -E '^DOMAIN=' .env 2>/dev/null | cut -d= -f2- || true)
fi
if [ -z "${DOMAIN:-}" ]; then
  IP=$(curl -4 -fsS https://api.ipify.org || curl -4 -fsS https://ifconfig.me)
  [ -n "$IP" ] || { echo "Could not detect the public IP; pass DOMAIN=... instead"; exit 1; }
  DOMAIN="${IP//./-}.sslip.io"
  echo "==> No DOMAIN given; using $DOMAIN (free hostname that resolves to $IP)"
fi
: "${ACME_EMAIL:?Set ACME_EMAIL (used for LetsEncrypt expiry notices)}"

echo "==> Docker"
if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker

echo "==> Firewall (ufw)"
if command -v ufw >/dev/null || apt-get install -y ufw; then
  ufw allow OpenSSH
  ufw allow 80/tcp          # Let's Encrypt + redirect to HTTPS
  ufw allow 443/tcp         # app, API, WebSockets, LiveKit signalling
  ufw allow 443/udp         # HTTP/3
  ufw allow 7881/tcp        # WebRTC over TCP
  ufw allow 3478/udp        # STUN/TURN
  ufw allow 5349/tcp        # TURN over TLS
  ufw allow 50000:60000/udp # WebRTC media
  ufw allow 30000:40000/udp # TURN relay
  ufw --force enable
fi

echo "==> Secrets (.env)"
touch .env && chmod 600 .env
get() { grep -E "^$1=" .env | head -1 | cut -d= -f2- || true; }
setv() { if grep -qE "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else echo "$1=$2" >> .env; fi; }
KEY=$(get LIVEKIT_API_KEY);    [ -n "$KEY" ] || KEY="API$(openssl rand -hex 8)"
SECRET=$(get LIVEKIT_API_SECRET); [ -n "$SECRET" ] || SECRET=$(openssl rand -base64 48 | tr -d '/+=\n')
setv DOMAIN "$DOMAIN"
setv ACME_EMAIL "$ACME_EMAIL"
setv LIVEKIT_API_KEY "$KEY"
setv LIVEKIT_API_SECRET "$SECRET"

echo "==> LiveKit config"
sed -e "s|__DOMAIN__|$DOMAIN|g" -e "s|__LIVEKIT_API_KEY__|$KEY|" -e "s|__LIVEKIT_API_SECRET__|$SECRET|" \
  deploy/livekit.yaml.template > deploy/livekit.yaml
chmod 600 deploy/livekit.yaml
mkdir -p data deploy/caddy/data deploy/caddy/config deploy/backups

echo "==> Start"
docker compose up -d --build

echo "==> Nightly backup (03:15) and monthly LiveKit restart to pick up the renewed TLS cert"
cat > /etc/cron.d/connect <<CRON
15 3 * * * root $ROOT/deploy/backup.sh >> /var/log/connect-backup.log 2>&1
40 4 1 * * root cd $ROOT && docker compose restart livekit >/dev/null 2>&1
CRON

echo
echo "Done. Open https://$DOMAIN"
echo "LiveKit waits for Caddy's certificate on first boot; it may restart a few times in the first minute."
echo "Check: docker compose ps   |   logs: docker compose logs -f app livekit caddy"
