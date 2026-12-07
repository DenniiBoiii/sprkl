#!/usr/bin/env bash
# Nightly backup for the public sprkl server.
#   /srv/sprkl/deploy/backup.sh
# Keeps 14 days of database dumps plus a rolling media tarball.
#
# If BACKUP_PASSPHRASE is set in deploy/.env (or the environment), both files
# are encrypted with AES-256 before they touch the disk. The passphrase must
# be stored somewhere other than this box, or the backups cannot be restored.
set -euo pipefail

cd "$(dirname "$0")"

# Load deploy/.env so cron does not need to duplicate every value.
if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

BACKUP_DIR=/srv/sprkl/backups
STAMP=$(date +%Y%m%d-%H%M%S)
mkdir -p "$BACKUP_DIR"

ENC_SUFFIX=""
if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
  command -v openssl >/dev/null 2>&1 || { echo "BACKUP_PASSPHRASE is set but openssl is missing"; exit 1; }
  ENC_SUFFIX=".enc"
else
  echo "warning: BACKUP_PASSPHRASE is not set — backups are unencrypted"
fi

encrypt() {
  if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
    openssl enc -aes-256-cbc -salt -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE
  else
    cat
  fi
}

DB_FILE="$BACKUP_DIR/db-$STAMP.dump$ENC_SUFFIX"
MEDIA_FILE="$BACKUP_DIR/media-$STAMP.tar.gz$ENC_SUFFIX"

# Postgres dump — small (10 MB today), so keep a fortnight.
docker compose exec -T db pg_dump -U sprkl -d sprkl -Fc | encrypt > "$DB_FILE"

# Media — 113 MB today. One rolling tarball is enough; rsync/s3 it off-box.
tar -C /srv/sprkl -czf - media | encrypt > "$MEDIA_FILE"

sha256sum "$DB_FILE" "$MEDIA_FILE" > "$BACKUP_DIR/$STAMP.sha256"

find "$BACKUP_DIR" -name 'db-*.dump*' -mtime +14 -delete
find "$BACKUP_DIR" -name 'media-*.tar.gz*' -mtime +3 -delete
find "$BACKUP_DIR" -name '*.sha256' -mtime +14 -delete
