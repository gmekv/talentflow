#!/usr/bin/env bash
# Nightly backup of every TalentFlow database (n8n + talentflow) and Postgres role.
# Runs pg_dumpall inside the postgres container, gzips it with a timestamp,
# checks the archive, and deletes backups older than RETENTION_DAYS.
# Settings can be overridden with environment variables (useful for testing).
set -euo pipefail

PROJECT_DIR="${PROJECT_DIR:-/opt/talentflow}"
BACKUP_DIR="${BACKUP_DIR:-$PROJECT_DIR/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-7}"

timestamp="$(date +%Y-%m-%d_%H%M%S)"
target="$BACKUP_DIR/talentflow_${timestamp}.sql.gz"
partial="$target.partial"
trap 'rm -f "$partial"' EXIT     # never leave a half-written file behind

umask 077                        # backups contain password hashes: root only
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

cd "$PROJECT_DIR"
docker compose exec -T postgres sh -c 'pg_dumpall -U "$POSTGRES_USER"' | gzip > "$partial"
gzip -t "$partial"               # check the archive can be read back
mv "$partial" "$target"          # only a complete, checked backup gets the final name

find "$BACKUP_DIR" -name 'talentflow_*.sql.gz' -type f -mmin +$((RETENTION_DAYS * 24 * 60)) -delete

echo "$(date -Is) backup ok: $target ($(du -h "$target" | cut -f1))"
