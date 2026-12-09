import { bindings, defineConfig } from "cf/config";

// The web Worker. Formerly wrangler.jsonc; translated by `cf migrate`, not
// redesigned. @cloudflare/vite-plugin reads this file for `vite dev` and
// `vite build`, and cf delegates its builds to Vite.
//
// Three shapes, picked by cf's context:
//   - mode "production": `vite build`'s default mode, which is what CI deploys
//     (`cf deploy --mode production`). Only ENVIRONMENT differs from dev; it
//     used to be the deploy-time `--var ENVIRONMENT:production`.
//   - isPreview: per-branch Worker Previews (`cf previews deploy`), below.
//   - anything else (`vite dev`'s "development"): local dev.

// Per-user rate limit for the server functions (withAuthenticatedUser),
// keyed on the Clerk user id: 300 requests a minute, checked before the
// first D1 write. Its own namespace, so a busy web tab can't use up the
// API's budget (1002) and lock out the phone. Counted per Cloudflare
// location, so it's approximate.
const USER_RATE_LIMIT = bindings.rateLimit({
  namespace: "1003",
  simple: { limit: 300, period: 60 },
});

export default defineConfig(({ isPreview, mode }) => ({
  worker: {
    name: "nylon-impossible",
    compatibilityDate: "2025-09-02",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint: "src/worker.ts",
    // Keep Preview URLs enabled across deploys — see src/api/cloudflare.config.ts
    // for the full rationale. A deploy otherwise resets them to match
    // workersDev (off) on every deploy, breaking preview URL minting.
    previewUrls: true,
    // Previews reuse the production Worker's hosting and don't apply domains.
    domains: ["nylonimpossible.com"],
    observability: { enabled: true },
    env: isPreview
      ? {
          // Worker Previews: per-branch preview deployments created by
          // `cf previews deploy`. Bindings are NOT inherited from production,
          // so the DB binding is repeated here, pointed at the SEPARATE
          // preview database (not prod's) — the same DB the API preview binds
          // to, kept isolated from prod data. Its schema is migrated by the
          // API's deploy-preview CI step. The API base URL the web app talks
          // to is a build-time Vite var (VITE_API_BASE_URL), wired to the
          // matching API preview URL in CI — not a binding, so it does not
          // appear here.
          ENVIRONMENT: bindings.text("preview"),
          DB: bindings.d1({
            name: "nylon-preview-db",
            id: "52fb439f-042d-4aea-9450-8667524ce6fd",
          }),
          USER_RATE_LIMIT,
        }
      : {
          // ensureUserExists (src/web/src/lib/auth.ts) gates its demo-account
          // seeding on this, the same way the API worker's ensureUser does.
          ENVIRONMENT: bindings.text(
            mode === "production" ? "production" : "development",
          ),
          // The SAME database as the API's. Locally, both read one sqlite
          // file under the repo root's .cloudflare/state (vite.config.ts's
          // persistState), which the root db:migrate script migrates from
          // src/api/migrations.
          DB: bindings.d1({
            name: "nylon-db",
            id: "8a5277a7-a021-4281-a643-1511d3b941f8",
          }),
          USER_RATE_LIMIT,
          // Declared, never valued: production's is a Worker secret (cf
          // workers secrets update), and local dev reads it from .dev.vars,
          // .env or the environment. Undeclared, cf passes nothing, and every
          // server render threw "Missing secretKey" (the marketing capture's
          // sign-in, since #948).
          CLERK_SECRET_KEY: bindings.secret(),
        },
  },
}));
