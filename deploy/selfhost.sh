#!/usr/bin/env bash
# One-command sprkl node installer.
#
#   ./deploy/selfhost.sh sprkl.example.com
#   ./deploy/selfhost.sh --dry-run sprkl.example.com
#
# It writes deploy/.env with generated secrets, then builds and starts the
# stack. It refuses to overwrite an existing deploy/.env.
set -euo pipefail
cd "$(dirname "$0")"

DRY_RUN=0
if [ "${1:-}" = "--dry-run" ]; then
  DRY_RUN=1
  shift
fi

DOMAIN="${1:-}"
if [ -z "$DOMAIN" ]; then
  printf 'Domain (for example sprkl.example.com): '
  read -r DOMAIN
fi
if ! [[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]]; then
  echo "Use a domain like sprkl.example.com" >&2
  exit 1
fi
if [ -f .env ]; then
  echo "deploy/.env already exists; refusing to overwrite it." >&2
  echo "Move it aside first if you really want a fresh install." >&2
  exit 1
fi
if ! command -v openssl >/dev/null 2>&1; then
  echo "openssl is required to generate secrets." >&2
  exit 1
fi

if [ "$DRY_RUN" = "0" ]; then
  if ! command -v docker >/dev/null 2>&1; then
    echo "Docker is required. Install Docker Engine and Docker Compose first." >&2
    exit 1
  fi
  if ! docker compose version >/dev/null 2>&1; then
    echo "Docker Compose v2 is required (docker compose)." >&2
    exit 1
  fi
fi

POSTGRES_PASSWORD=$(openssl rand -base64 32 | tr -d '\n')
BACKUP_PASSPHRASE=$(openssl rand -base64 32 | tr -d '\n')

ENV_CONTENT=$(sed \
  -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=${POSTGRES_PASSWORD}|" \
  -e "s|^DOMAIN=.*|DOMAIN=${DOMAIN}|" \
  -e "s|^VITE_API_BASE=.*|VITE_API_BASE=https://${DOMAIN}/api|" \
  -e "s|^VITE_WS_BASE=.*|VITE_WS_BASE=wss://${DOMAIN}/api/ws|" \
  -e "s|^PUBLIC_BASE_URL=.*|PUBLIC_BASE_URL=https://${DOMAIN}|" \
  -e "s|^MAIL_FROM=.*|MAIL_FROM=\"sprkl <noreply@${DOMAIN}>\"|" \
  -e "s|^ADMIN_EMAIL=.*|ADMIN_EMAIL=admin@${DOMAIN}|" \
  -e "s|^BACKUP_PASSPHRASE=.*|BACKUP_PASSPHRASE=${BACKUP_PASSPHRASE}|" \
  .env.example)

if [ "$DRY_RUN" = "1" ]; then
  echo "Dry run: would write deploy/.env for ${DOMAIN}"
  echo "  API:    https://${DOMAIN}/api"
  echo "  Socket: wss://${DOMAIN}/api/ws"
  echo "  Secrets would be generated for Postgres and backups."
  echo "  Then: docker compose up -d --build"
  exit 0
fi

umask 077
printf '%s\n' "$ENV_CONTENT" > .env
umask 022

echo "Wrote deploy/.env for ${DOMAIN}"
echo "Generating TLS on first request; starting the stack..."
docker compose up -d --build

cat <<EOF

sprkl is starting at https://${DOMAIN}
Health check: https://${DOMAIN}/api/config

Keep this backup passphrase somewhere other than this server:
  ${BACKUP_PASSPHRASE}

Nightly backups: deploy/backup.sh
EOF
