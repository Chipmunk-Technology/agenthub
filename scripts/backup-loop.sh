#!/bin/sh
# Periodic PostgreSQL backup with retention. Runs in the `backup` service (postgres:17-alpine, which ships pg_dump).
#   sh backup-loop.sh        back up now, then again every BACKUP_INTERVAL_HOURS (default 24)
#   sh backup-loop.sh once   back up once and exit
# BACKUP_PING_URL (optional): an Uptime Kuma "push" monitor URL, called after each successful backup,
# so a missed or failed backup raises an alert instead of passing silently.
set -eu

DIR="${BACKUP_DIR:-/backups}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
EVERY_HOURS="${BACKUP_INTERVAL_HOURS:-24}"

backup_once() {
  rm -f "$DIR"/*.partial
  name="agenthub-$(date -u +%Y%m%d-%H%M%S).dump"
  # Written under a temporary name and renamed, so a half-written file is never taken for a backup.
  pg_dump --format=custom --no-owner "$DATABASE_URL" > "$DIR/$name.partial"
  mv "$DIR/$name.partial" "$DIR/$name"
  find "$DIR" -name 'agenthub-*.dump' -mtime +"$KEEP_DAYS" -delete
  echo "backup ok: $name ($(wc -c < "$DIR/$name") bytes)"
  if [ -n "${BACKUP_PING_URL:-}" ]; then wget -q -O /dev/null "$BACKUP_PING_URL" || echo "could not reach BACKUP_PING_URL" >&2; fi
}

if [ "${1:-}" = "once" ]; then
  backup_once
  exit 0
fi

while true; do
  backup_once || echo "backup FAILED" >&2
  sleep $((EVERY_HOURS * 3600))
done
