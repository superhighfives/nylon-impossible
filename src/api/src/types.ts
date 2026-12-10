export type Env = {
  Bindings: {
    DB: D1Database;
    USER_SYNC: DurableObjectNamespace;
    CLERK_SECRET_KEY: string;
    CLERK_PUBLISHABLE_KEY: string;
    CLERK_WEBHOOK_SECRET?: string;
    SENTRY_DSN?: string;
    ENVIRONMENT?: string;
    // "owner/name" of the repo in-app feedback is filed to. Public, set in
    // cloudflare.config.ts.
    FEEDBACK_REPO?: string;
    // Fine-grained PAT scoped to FEEDBACK_REPO only (Contents + Issues
    // read/write; main's branch protection still applies). Set with `cf workers secrets update`; /feedback answers
    // feedback_unavailable without it.
    GITHUB_FEEDBACK_TOKEN?: string;
    // Workers rate limit for /v1, keyed on the personal API token's id
    // (60 requests a minute). In cloudflare.config.ts, production and previews.
    V1_RATE_LIMIT: RateLimit;
    // Workers rate limit for every route behind authMiddleware, keyed on the
    // Clerk user id (300 requests a minute). In cloudflare.config.ts,
    // production and previews.
    USER_RATE_LIMIT: RateLimit;
  };
  Variables: {
    userId: string;
    role: "admin" | null;
    // Set by tokenMiddleware on /v1/*: the personal API token's row id.
    tokenId: string;
  };
};
