/**
 * Verified claims from a Google-signed ID token carried on requests from the
 * Gmail add-on. Only the fields we rely on are typed; `sub` and `email`
 * identify the end user for `resolveNylonUser`.
 */
export interface GoogleIdTokenClaims {
  iss: string;
  aud: string;
  sub: string;
  email?: string;
  email_verified?: boolean;
  exp: number;
}

export type Env = {
  Bindings: {
    DB: D1Database;
    USER_SYNC: DurableObjectNamespace;
    CLERK_SECRET_KEY: string;
    CLERK_PUBLISHABLE_KEY: string;
    CLERK_WEBHOOK_SECRET?: string;
    SENTRY_DSN?: string;
    ENVIRONMENT?: string;
    // Target audience the Gmail add-on's Google-signed ID tokens must carry in
    // their `aud` claim — the add-on endpoint URL configured in Google Cloud.
    // Public (not a secret); set in cloudflare.config.ts. verifyGoogleIdToken fails
    // closed if it's unset.
    GMAIL_ADDON_AUDIENCE?: string;
    // Public base URL of the web app, used to build the connect-flow link on the
    // "Connect Nylon" card. Set in cloudflare.config.ts; defaults to production.
    WEB_BASE_URL?: string;
    // HMAC secret shared with the web Worker to sign/verify the connect-flow
    // state (prevents binding an attacker's Gmail identity to a victim's
    // account). Set with `cf workers secrets update`, so it's absent from
    // cloudflare.config.ts.
    GMAIL_ADDON_STATE_SECRET?: string;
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
    // Set by verifyGoogleIdToken on the /gmail-addon/* routes.
    googleClaims: GoogleIdTokenClaims;
    // Set by tokenMiddleware on /v1/*: the personal API token's row id.
    tokenId: string;
  };
};
