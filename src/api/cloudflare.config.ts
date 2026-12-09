import { bindings, defineConfig, exports, triggers } from "cf/config";

// The API Worker. Formerly wrangler.jsonc (and wrangler.test.jsonc, now the
// "test" mode below); translated by `cf migrate`, not redesigned.
//
// Three shapes, picked by cf's context:
//   - mode "production": what CI deploys (`cf deploy --mode production`).
//     Only ENVIRONMENT differs from local dev; it used to be the deploy-time
//     `--var ENVIRONMENT:production`.
//   - isPreview: per-branch Worker Previews (`cf previews deploy`). Bindings
//     and vars aren't inherited from production, so the preview branch lists
//     everything it needs (see `previewEnv`).
//   - mode "test": the vitest suite (Vitest's mode is "test"); see `testEnv`.
//
// D1 migrations no longer live here: cf takes the database id and the
// migrations directory on the command line (`cf d1 migrations apply <id>
// --dir src/api/migrations`). See the root package.json's db:* scripts and
// web-deploy.yml.

const PRODUCTION_DB_ID = "8a5277a7-a021-4281-a643-1511d3b941f8";
// Previews get their OWN D1 (not prod's) so preview code can't touch real
// data and preview/dev-instance user rows stay isolated. CI migrates it with
// `cf d1 migrations apply` before the preview deploys (web-deploy.yml).
// web-deploy.yml repeats both ids (NYLON_DB_ID, NYLON_PREVIEW_DB_ID), as does
// src/web/cloudflare.config.ts; `bun run lint` fails if they drift
// (scripts/check-d1-ids.mjs).
const PREVIEW_DB_ID = "52fb439f-042d-4aea-9450-8667524ce6fd";

// Target audience(s) for the Gmail add-on's Google-signed ID tokens. For the
// Workspace add-on alternate runtime, Google sets each token's `aud` to the
// exact endpoint URL it POSTs to — so this is the comma-separated allow-list
// of every endpoint Google calls, not the base path. Public, not a secret.
// GMAIL_ADDON_STATE_SECRET is a secret — `cf workers secrets update`.
const GMAIL_ADDON_AUDIENCE =
  "https://api.nylonimpossible.com/gmail-addon/homepage,https://api.nylonimpossible.com/gmail-addon/contextual,https://api.nylonimpossible.com/gmail-addon/actions/quick-add,https://api.nylonimpossible.com/gmail-addon/actions/add-from-message,https://api.nylonimpossible.com/gmail-addon/actions/toggle,https://api.nylonimpossible.com/gmail-addon/actions/undo-add,https://api.nylonimpossible.com/gmail-addon/actions/refresh";
const WEB_BASE_URL = "https://www.nylonimpossible.com";
// Repo in-app feedback is filed to (screenshots go to its feedback-assets
// branch). GITHUB_FEEDBACK_TOKEN (a fine-grained PAT scoped to this repo) is
// a secret — `cf workers secrets update`.
const FEEDBACK_REPO = "superhighfives/nylon-impossible";

// Per-token rate limit for the public /v1 API (60 requests a minute), keyed
// on the personal API token's id. Counted per Cloudflare location, so it's
// approximate: a cheap guard that sets the 429 contract.
const V1_RATE_LIMIT = bindings.rateLimit({
  namespace: "1001",
  simple: { limit: 60, period: 60 },
});
// The same guard for every signed-in route (authMiddleware), keyed on the
// Clerk user id: 300 a minute, room for quick ticks on two devices. The web
// worker has its own (namespace 1003).
const USER_RATE_LIMIT = bindings.rateLimit({
  namespace: "1002",
  simple: { limit: 300, period: 60 },
});

const USER_SYNC = bindings.durableObject({
  worker: "nylon-impossible-api",
  exportName: "UserSync",
});

// Production and local dev (`cf dev`).
function productionEnv(mode: string | undefined) {
  return {
    ENVIRONMENT: bindings.text(
      mode === "production" ? "production" : "development",
    ),
    GMAIL_ADDON_AUDIENCE: bindings.text(GMAIL_ADDON_AUDIENCE),
    WEB_BASE_URL: bindings.text(WEB_BASE_URL),
    FEEDBACK_REPO: bindings.text(FEEDBACK_REPO),
    DB: bindings.d1({ name: "nylon-db", id: PRODUCTION_DB_ID }),
    USER_SYNC,
    V1_RATE_LIMIT,
    USER_RATE_LIMIT,
    // A declaration, not a value: production's is a Worker secret (cf
    // workers secrets update), and local dev reads it from .dev.vars, .env
    // or the environment. Undeclared, cf passes nothing, and every signed-in
    // route answered 401 (the web composer's adds, since #948).
    CLERK_SECRET_KEY: bindings.secret(),
  };
}

// Worker Previews: per-branch preview deployments created by
// `cf previews deploy`.
//   - DB is a SEPARATE preview database (not prod's), so preview code can't
//     read or write real todo data and dev-instance user rows stay out of the
//     production users table. The API provisions a user row on demand from
//     Clerk (ensureUser, shared by /users/me and /todos/sync), since the Clerk
//     signup webhook only fires in prod.
//   - USER_SYNC Durable Object state is auto-isolated per preview by the
//     platform; the binding still has to be declared so the class resolves.
//   - Cron triggers only ever fire on the production deployment, never on
//     previews. So the hourly list-sweep cron does NOT run against prod D1
//     from a preview — it's only exercised after merge.
// Secrets are not inherited either — CI uploads them per preview, against the
// Clerk *development* instance (`--secrets-file` on the "Deploy preview API"
// step in web-deploy.yml).
function previewEnv() {
  return {
    ENVIRONMENT: bindings.text("preview"),
    GMAIL_ADDON_AUDIENCE: bindings.text(GMAIL_ADDON_AUDIENCE),
    WEB_BASE_URL: bindings.text(WEB_BASE_URL),
    FEEDBACK_REPO: bindings.text(FEEDBACK_REPO),
    DB: bindings.d1({ name: "nylon-preview-db", id: PREVIEW_DB_ID }),
    USER_SYNC,
    V1_RATE_LIMIT,
    USER_RATE_LIMIT,
  };
}

// The vitest suite (formerly wrangler.test.jsonc). No ENVIRONMENT, test-only
// stand-ins for the two secrets, and a feedback repo that isn't the real one.
function testEnv() {
  return {
    GMAIL_ADDON_AUDIENCE: bindings.text(
      "https://api.nylonimpossible.com/gmail-addon",
    ),
    WEB_BASE_URL: bindings.text(WEB_BASE_URL),
    GMAIL_ADDON_STATE_SECRET: bindings.text("test-addon-state-secret"),
    FEEDBACK_REPO: bindings.text("superhighfives/nylon-feedback-test"),
    GITHUB_FEEDBACK_TOKEN: bindings.text("test-feedback-token"),
    DB: bindings.d1({ name: "nylon-db", id: PRODUCTION_DB_ID }),
    USER_SYNC,
    V1_RATE_LIMIT,
    // The suite's SELF.fetch calls all sign in as one user, so this limit
    // stays out of their way. rate-limit.test.ts swaps in a limiter held to
    // the production number above.
    USER_RATE_LIMIT: bindings.rateLimit({
      namespace: "1002",
      simple: { limit: 100000, period: 60 },
    }),
  };
}

export default defineConfig(({ isPreview, mode }) => {
  const worker = {
    name: "nylon-impossible-api",
    compatibilityDate: "2025-09-02",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "src/index.ts",
    observability: { enabled: true },
    exports: {
      // Wrangler's Durable Object migration tag "v1" (new_classes: UserSync),
      // already applied in production. `new_classes` is the key-value storage
      // backend, which cf calls "legacy-kv", and production's namespace keeps
      // it. Each preview provisions a namespace of its own, and Cloudflare no
      // longer creates key-value ones ("new namespaces must use storage:
      // 'sqlite'"), so previews use SQLite. UserSync stores nothing (it only
      // fans WebSocket messages out), so the backend makes no difference to it.
      UserSync: exports.durableObject({
        storage: isPreview ? "sqlite" : "legacy-kv",
      }),
    },
  };

  if (mode === "test") return { worker: { ...worker, env: testEnv() } };

  return {
    worker: {
      ...worker,
      // Keep Preview URLs enabled across deploys. Preview URLs default to
      // matching `workersDev` (off here — we serve production on a custom
      // domain), so every deploy would silently reset them off, wiping any
      // dashboard enable and leaving `cf previews deploy` with no URL to mint
      // (breaks the deploy-preview CI job). Declaring it here makes it stick.
      // Independent of `workersDev`, so production stays off workers.dev.
      previewUrls: true,
      // Previews reuse the production Worker's hosting and don't apply
      // domains.
      domains: ["api.nylonimpossible.com"],
      // Production only: a preview upload rejects `triggers` (cron triggers
      // never fire on previews anyway).
      triggers: isPreview
        ? undefined
        : [
            // Hourly, not daily — the sweep checks per-user whether it's
            // currently local midnight in *that user's* timezone, so it must
            // run often enough to catch every timezone's midnight within an
            // hour.
            triggers.scheduled({ schedule: "0 * * * *" }),
          ],
      env: isPreview ? previewEnv() : productionEnv(mode),
    },
  };
  // SENTRY_DSN, CLERK_SECRET_KEY and the other secrets are set with
  // `cf workers secrets update <NAME> --worker nylon-impossible-api`.
});
