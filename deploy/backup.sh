#!/usr/bin/env bash
# Nightly backup for the public sprkl server.
#   /srv/sprkl/deploy/backup.sh
# Keeps 14 days of database dumps plus a rolling media tarball.
set -euo pipefail

cd "$(dirname "$0")"
BACKUP_DIR=/srv/sprkl/backups
STAMP=$(date +%Y%m%d-%H%M%S)
mkdir -p "$BACKUP_DIR"

# Postgres dump — small (10 MB today), so keep a fortnight.
docker compose exec -T db pg_dump -U sprkl -d sprkl -Fc > "$BACKUP_DIR/db-$STAMP.dump"

# Media — 113 MB today. One rolling tarball is enough; rsync/s3 it off-box.
tar -C /srv/sprkl -czf "$BACKUP_DIR/media-$STAMP.tar.gz" media

find "$BACKUP_DIR" -name 'db-*.dump' -mtime +14 -delete
find "$BACKUP_DIR" -name 'media-*.tar.gz' -mtime +3 -delete
