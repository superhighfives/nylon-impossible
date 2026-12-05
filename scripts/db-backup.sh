#!/bin/bash
# Copies the LOCAL Miniflare database only (handy before `db:reset`). It never
# touches production. Production D1 is exported daily to R2 by the "Back up
# D1" workflow (.github/workflows/d1-backup.yml); fetch one of those with
# `bun run db:backup:fetch`.
set -e

DB_STATE=".cloudflare/state/v3/d1/miniflare-D1DatabaseObject"
BACKUP_DIR=".cloudflare/backups"
TIMESTAMP=$(date +%Y%m%d-%H%M%S)
BACKUP_FILE="$BACKUP_DIR/db-$TIMESTAMP.sqlite"

mkdir -p "$BACKUP_DIR"
cp "$DB_STATE"/*.sqlite "$BACKUP_FILE"

echo "Backup created: $BACKUP_FILE"
