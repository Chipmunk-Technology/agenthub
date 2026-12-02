#!/bin/sh
# Proves the newest backup can be restored, and measures how long that takes (the RTO for today's data size).
# Restores into a scratch database next to the live one, checks it, and drops it. The live database is only read.
#   docker compose run --rm backup sh /scripts/restore-drill.sh
# Exits non-zero if there is no backup, the restore fails, or the restored schema does not match the live one.
set -eu

DIR="${BACKUP_DIR:-/backups}"
latest="$(ls -1t "$DIR"/agenthub-*.dump 2>/dev/null | head -n 1 || true)"
[ -n "$latest" ] || { echo "no backup found in $DIR" >&2; exit 1; }

scratch="drill_$(date -u +%Y%m%d%H%M%S)"
admin_url="$(echo "$DATABASE_URL" | sed 's#/[^/]*$#/postgres#')"
scratch_url="$(echo "$DATABASE_URL" | sed "s#/[^/]*\$#/$scratch#")"

cleanup() { psql "$admin_url" -c "drop database if exists \"$scratch\"" > /dev/null 2>&1 || true; }
trap cleanup EXIT

start="$(date +%s)"
psql "$admin_url" -v ON_ERROR_STOP=1 -c "create database \"$scratch\"" > /dev/null
pg_restore --no-owner --exit-on-error --dbname="$scratch_url" "$latest"
elapsed=$(($(date +%s) - start))

count() { psql "$1" -Atc "$2"; }
live_migrations="$(count "$DATABASE_URL" 'select count(*) from drizzle.__drizzle_migrations')"
restored_migrations="$(count "$scratch_url" 'select count(*) from drizzle.__drizzle_migrations')"
users="$(count "$scratch_url" 'select count(*) from "user"')"
agents="$(count "$scratch_url" 'select count(*) from agents')"
messages="$(count "$scratch_url" 'select count(*) from messages')"

# A backup taken before the latest migration would restore into an older schema: say so loudly.
if [ "$live_migrations" != "$restored_migrations" ]; then
  echo "schema mismatch: live has $live_migrations migrations, backup has $restored_migrations" >&2
  exit 1
fi
echo "restore drill ok: $(basename "$latest") restored in ${elapsed}s (users=$users agents=$agents messages=$messages migrations=$restored_migrations)"
