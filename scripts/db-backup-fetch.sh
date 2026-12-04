#!/bin/bash
# Fetch a production D1 export that the "Back up D1" workflow
# (.github/workflows/d1-backup.yml) wrote to R2, and load it into a local
# SQLite file you can query.
#
#   bun run db:backup:fetch          lists the newest exports
#   bun run db:backup:fetch <key>    downloads one into .wrangler/backups/
#
# Read-only against production: it lists and downloads, and never writes to
# D1 or R2. Writing a row back is the runbook in the d1-migrations skill
# ("Recovering a row from a backup"), and is always the owner's call.
#
# Uses wrangler's own login (`wrangler login`), or CLOUDFLARE_API_TOKEN and
# CLOUDFLARE_ACCOUNT_ID if they're set.
set -euo pipefail

BUCKET="nylon-d1-backups"
PREFIX="d1/"
SHOW=10

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BACKUP_DIR="$ROOT/.wrangler/backups"
cd "$ROOT"

for tool in jq sqlite3 gunzip; do
  command -v "$tool" >/dev/null || { echo "Needs $tool on PATH." >&2; exit 1; }
done

list_exports() {
  local token account cursor="" page
  token="$(bunx wrangler auth token --json | jq -r '.token // empty')"
  [ -n "$token" ] || { echo "Not logged in: run 'bunx wrangler login'." >&2; exit 1; }
  account="${CLOUDFLARE_ACCOUNT_ID:-}"
  if [ -z "$account" ]; then
    account="$(bunx wrangler whoami --json | jq -r 'if (.accounts | length) == 1 then .accounts[0].id else empty end')"
    [ -n "$account" ] || { echo "Set CLOUDFLARE_ACCOUNT_ID: this login sees more than one account." >&2; exit 1; }
  fi

  # wrangler has no `r2 object list`, so this asks the API directly, a page
  # at a time. Keys sort by time, so the newest come last.
  while :; do
    page="$(curl -fsS -G -H "Authorization: Bearer $token" \
      "https://api.cloudflare.com/client/v4/accounts/$account/r2/buckets/$BUCKET/objects" \
      --data-urlencode "prefix=$PREFIX" --data-urlencode "per_page=1000" \
      ${cursor:+--data-urlencode "cursor=$cursor"})"
    echo "$page" | jq -r '.result[] | "\(.key)\t\(.size)\t\(.last_modified)"'
    cursor="$(echo "$page" | jq -r 'if .result_info.is_truncated then .result_info.cursor else empty end')"
    [ -n "$cursor" ] || break
  done
}

if [ $# -eq 0 ]; then
  exports="$(list_exports | sort)"
  if [ -z "$exports" ]; then
    echo "No exports under $BUCKET/$PREFIX yet."
    exit 0
  fi
  echo "Newest exports in $BUCKET (key, bytes, uploaded):"
  echo "$exports" | tail -n "$SHOW" | column -t -s $'\t'
  echo
  echo "Fetch one: bun run db:backup:fetch <key>"
  exit 0
fi

key="${1#"$BUCKET"/}"
case "$key" in
  "$PREFIX"*.sql.gz) ;;
  *) echo "Expected a key like ${PREFIX}2026/12/2026-12-05T1000Z.sql.gz, got: $1" >&2; exit 1 ;;
esac

name="$(basename "$key" .sql.gz)"
gz="$BACKUP_DIR/$name.sql.gz"
sql="$BACKUP_DIR/$name.sql"
db="$BACKUP_DIR/$name.sqlite"
mkdir -p "$BACKUP_DIR"
rm -f "$gz" "$sql" "$db"

bunx wrangler r2 object get "$BUCKET/$key" --remote --file "$gz"
gunzip "$gz"
sqlite3 -bail "$db" ".read $sql"
rm -f "$sql"

echo
echo "todos: $(sqlite3 "$db" "select count(*) from todos") rows"
echo "$db"
