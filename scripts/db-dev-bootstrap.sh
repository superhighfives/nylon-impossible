#!/bin/bash
set -e

# CI workflows (marketing.yml, marketing-test.yml, ...) already migrate and
# seed their own local D1 explicitly, with workflow-specific seed data, before
# spawning `bun run --cwd src/web dev` directly. That spawn bypasses this predev
# hook's intended target (a developer's local `bun run web:dev`) but still
# triggers it, so left unguarded this hook races — and used to crash —
# generate.ts's own syncLocalD1Storage() retry, which already handles the
# same underlying per-worker local-D1-file divergence more safely (it copies
# the already-seeded file across instead of independently reseeding).
if [ -n "${CI:-}" ]; then
  echo "CI detected — skipping local D1 auto-migrate/seed (the workflow manages its own D1 state)."
  exit 0
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

cd "$ROOT_DIR"

# The one local D1 the API and web dev servers share (see the root
# package.json's db:* scripts). cf addresses D1 by id, not binding.
DB_ID=8a5277a7-a021-4281-a643-1511d3b941f8
STATE=.cloudflare/state

echo "Ensuring local dev D1 is migrated..."
npx cf d1 migrations apply "$DB_ID" --local --persist-to "$STATE" --dir src/api/migrations > /dev/null

# `cf d1 raw`, not `cf d1 query`: in cf 1.0.0-rc.7 query has no local
# equivalent. raw returns rows as arrays.
USER_COUNT=$(npx cf d1 raw "$DB_ID" --local --persist-to "$STATE" --sql "SELECT COUNT(*) FROM users" 2>/dev/null \
  | node -e '
      let data = "";
      process.stdin.on("data", (d) => { data += d; });
      process.stdin.on("end", () => {
        try {
          const parsed = JSON.parse(data);
          const count = parsed[0]?.results?.rows?.[0]?.[0];
          if (typeof count !== "number") throw new Error("no count in the output");
          console.log(count);
        } catch (err) {
          // Fail loud rather than reporting "0 users": a false 0 here
          // triggers a reseed, and seed.sql opens with DELETE FROM on every
          // table, so silently swallowing a parse failure would wipe the
          // local dev DB instead of surfacing the real error.
          console.error("Failed to parse cf d1 raw output:", err.message);
          process.exit(1);
        }
      });
    ')

if [ "$USER_COUNT" = "0" ]; then
  echo "Local dev database is empty — seeding..."
  bun run db:seed
fi
