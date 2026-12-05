import { defineConfig } from "cf/config";

// The admin Worker: static assets only, built by Vite into ./dist and
// deployed with `cf deploy dist`. Formerly wrangler.jsonc; translated by
// `cf migrate`, not redesigned.
export default defineConfig({
  worker: {
    name: "nylon-impossible-admin",
    compatibilityDate: "2025-09-02",
    domains: ["admin.nylonimpossible.com"],
    assets: { notFoundHandling: "single-page-application" },
    observability: { enabled: true },
  },
});
