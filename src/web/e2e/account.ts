/**
 * The smoke suite's own user: one per PR (or `local`), created in the Clerk
 * development instance and seeded into the D1 the app under test reads. Every
 * preview shares one preview D1, so nothing here touches rows that aren't
 * this user's.
 */

import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildResetSql,
  buildSeedSql,
} from "@nylon-impossible/shared/seed-account";

const WEB_DIR = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const ROOT = resolve(WEB_DIR, "../..");
const CF = join(WEB_DIR, "node_modules/.bin/cf");

/** The zone the seed's due days use; playwright.config.ts's timezoneId too. */
export const TIME_ZONE = "UTC";

export const run = process.env.SMOKE_PR || "local";
export const email = `smoke-pr-${run}+clerk_test@nylonimpossible.com`;
/** Prefix of the ids this run seeds; the seed clears them by exact id. */
const idPrefix = `smoke-${run}-`;

export function secretKey(): string {
  const key = process.env.CLERK_SECRET_KEY;
  if (!key) throw new Error("Set CLERK_SECRET_KEY (the Clerk dev instance's)");
  return key;
}

/**
 * Where the app under test keeps its data: the shared preview D1 for a
 * deployed preview, the local D1 for `vite dev`. SMOKE_D1 overrides.
 */
function target(): "preview" | "local" {
  const forced = process.env.SMOKE_D1;
  if (forced === "preview" || forced === "local") return forced;
  const host = new URL(process.env.BASE_URL ?? "http://localhost").hostname;
  return host === "localhost" || host === "127.0.0.1" ? "local" : "preview";
}

function cf(args: string[]): string {
  return execFileSync(CF, args, {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 120_000,
  });
}

/**
 * The D1 the app under test reads, as `cf d1` arguments: the shared preview
 * database for a deployed preview, or the local one the API and web dev
 * servers share (root package.json's db:* scripts). cf addresses D1 by id.
 */
function d1Target(): string[] {
  if (target() === "preview") return ["52fb439f-042d-4aea-9450-8667524ce6fd"];
  return [
    "8a5277a7-a021-4281-a643-1511d3b941f8",
    "--local",
    "--persist-to",
    ".cloudflare/state",
  ];
}

/**
 * Run `sql` against the D1 the app under test reads, and return the first
 * statement's rows. `cf d1 raw`, not `cf d1 query`: in cf 1.0.0-rc.7 query
 * has no local equivalent. raw returns rows as arrays.
 *
 * `--sql=<sql>`, in one argument: as `--sql <sql>`, a value that starts with
 * a `--` comment is parsed as another flag.
 */
export function execute(sql: string): unknown[][] {
  const out = cf(["d1", "raw", ...d1Target(), `--sql=${sql}`]);
  const parsed = JSON.parse(out) as { results?: { rows?: unknown[][] } }[];
  return parsed[0]?.results?.rows ?? [];
}

/** Replace the smoke user's rows with the demo set (seed-account.ts). */
export function seed(userId: string): void {
  execute(buildSeedSql({ userId, email, timeZone: TIME_ZONE, idPrefix }));
}

/** Delete the smoke user and every row of theirs. */
export function reset(userId: string): void {
  execute(buildResetSql(userId));
}

/** How many rows still belong to `userId`, across the tables that hold them. */
export function countRows(userId: string): number {
  const id = userId.replace(/'/g, "''");
  const [[n] = []] = execute(
    `SELECT (SELECT count(*) FROM users WHERE id = '${id}') + (SELECT count(*) FROM lists WHERE user_id = '${id}') + (SELECT count(*) FROM todos WHERE user_id = '${id}') AS n`,
  );
  return typeof n === "number" ? n : Number.NaN;
}
