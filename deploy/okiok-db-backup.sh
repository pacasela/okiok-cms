#!/bin/bash
# /usr/local/bin/okiok-db-backup
# Ежедневный дамп PostgreSQL (board_main) в /home/ubuntu/backups/db с ротацией.
# Запускается systemd-таймером okiok-db-backup.timer (03:30 UTC).
set -euo pipefail

BACKUP_DIR="/home/ubuntu/backups/db"
KEEP_DAYS="${OKIOK_BACKUP_KEEP_DAYS:-14}"
DB_NAME="board_main"

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
FILE="$BACKUP_DIR/${DB_NAME}_${STAMP}.sql.gz"
TMP="$FILE.tmp"

# --no-owner/--no-privileges: дамп переносим на другой сервер без ролей.
runuser -u postgres -- pg_dump --no-owner --no-privileges "$DB_NAME" | gzip -9 > "$TMP"
chmod 600 "$TMP"
gzip -t "$TMP"
mv -f "$TMP" "$FILE"

# Ротация старых дампов.
find "$BACKUP_DIR" -maxdepth 1 -type f -name "${DB_NAME}_*.sql.gz" -mtime +"$KEEP_DAYS" -delete

echo "$(date -u +%FT%TZ) backup ok: $FILE ($(stat -c%s "$FILE") bytes)"
