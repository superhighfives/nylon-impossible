#!/bin/bash
set -e

DB_STATE=".cloudflare/state/v3/d1/miniflare-D1DatabaseObject"

echo "Removing local D1 database..."
rm -f "$DB_STATE"/*.sqlite*

echo "Re-applying migrations..."
bun run db:migrate
