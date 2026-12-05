import { deleteExpiredTombstones } from "@nylon-impossible/shared/tombstones";
import * as Sentry from "@sentry/cloudflare";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { deleteUserAsAdmin, listUsers } from "./handlers/admin";
import {
  createApiToken,
  deleteApiToken,
  getApiToken,
} from "./handlers/api-token";
import { submitFeedback } from "./handlers/feedback";
import {
  gmailAddonAddFromMessage,
  gmailAddonQuickAdd,
  gmailAddonRefresh,
  gmailAddonToggle,
  gmailAddonUndoAdd,
} from "./handlers/gmail-addon/actions";
import { gmailAddonContextual } from "./handlers/gmail-addon/contextual";
import { gmailAddonHomepage } from "./handlers/gmail-addon/homepage";
import { createList, deleteList, getLists, updateList } from "./handlers/lists";
import { processTodo } from "./handlers/process";
import { smartCreate } from "./handlers/smart-create";
import { syncTodos } from "./handlers/sync";
import {
  createTodoUrl,
  deleteTodoUrl,
  updateTodoUrl,
} from "./handlers/todo-urls";
import { getTodo, listTodos } from "./handlers/todos";
import { deleteMe, disconnectGmail, getMe, updateMe } from "./handlers/users";
import { v1List, v1Lists, v1ListTodos, v1Todo } from "./handlers/v1";
import { clerkWebhook } from "./handlers/webhooks";
import { createWsTicket } from "./handlers/ws-ticket";
import { verifyGoogleIdToken } from "./lib/addon-auth";
import { tokenMiddleware } from "./lib/api-token";
import { authMiddleware, requireAdmin } from "./lib/auth";
import { getDb } from "./lib/db";
import { apiError } from "./lib/errors";
import { runListSweep } from "./lib/list-sweep";
import { withRetry } from "./lib/retry";
import { beforeSend } from "./lib/sentry";
import { redeemWsTicket } from "./lib/ws-ticket";
import type { Env } from "./types";

export { UserSync } from "./durable-objects/UserSync";

const app = new Hono<Env>();

// CORS
const ALLOWED_ORIGINS =
  /^https:\/\/(www\.|admin\.)?nylonimpossible\.com$|^https:\/\/(?:api-)?pr-\d+\.nylonimpossible\.com$/;
const LOCALHOST_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
// Worker Previews serve the web app from a
// <preview>-<worker>.<subdomain>.workers.dev origin. Only trusted outside
// production (the preview API runs with ENVIRONMENT: "preview"), so prod CORS
// stays pinned to our own domains and never opens up to arbitrary *.workers.dev.
const WORKERS_DEV_ORIGIN =
  /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.workers\.dev$/;

app.use("*", (c, next) => {
  const isDev = c.env.ENVIRONMENT !== "production";
  return cors({
    origin: (origin) => {
      if (isDev && LOCALHOST_ORIGIN.test(origin)) return origin;
      if (isDev && WORKERS_DEV_ORIGIN.test(origin)) return origin;
      return ALLOWED_ORIGINS.test(origin) ? origin : null;
    },
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization"],
    maxAge: 86400,
  })(c, next);
});

// Health check
app.get("/", (c) => c.text("OK"));
app.get("/health", (c) => c.text("OK"));

// WebSocket upgrade. Auth is a one-use ticket from POST /ws/ticket, never a
// session token: a URL ends up in logs.
app.get("/ws", async (c) => {
  if (c.req.header("Upgrade") !== "websocket") {
    return apiError(c, "websocket_upgrade_required");
  }

  const userId = await redeemWsTicket(getDb(c.env.DB), c.req.query("ticket"));
  if (!userId) {
    return apiError(c, "unauthorized");
  }

  const id = c.env.USER_SYNC.idFromName(userId);
  const stub = c.env.USER_SYNC.get(id);
  return stub.fetch(c.req.raw);
});

// The ticket itself takes a session token, in the Authorization header.
app.use("/ws/ticket", authMiddleware);
app.post("/ws/ticket", createWsTicket);

// Auth middleware for todo routes
app.use("/todos/*", authMiddleware);
app.use("/todos", authMiddleware);

// Auth middleware for list routes
app.use("/lists/*", authMiddleware);
app.use("/lists", authMiddleware);

// Auth middleware for user routes
app.use("/users/*", authMiddleware);

// Admin routes (auth + admin role required)
app.use("/admin/*", authMiddleware, requireAdmin);
app.use("/feedback", authMiddleware, requireAdmin);

// The public read-only API: personal API tokens only, never a session token
// (and the routes above never take a personal token). See handlers/v1.ts.
app.use("/v1/*", tokenMiddleware);

// Clerk webhooks (Svix signature is the auth — NOT wrapped in authMiddleware)
app.post("/webhooks/clerk", clerkWebhook);

// Gmail add-on: Google-signed ID token is the auth (like the Clerk webhook,
// deliberately NOT wrapped in authMiddleware). Google's calls are
// server-to-server, so CORS/ALLOWED_ORIGINS doesn't apply.
app.use("/gmail-addon/*", verifyGoogleIdToken);
app.post("/gmail-addon/homepage", gmailAddonHomepage);
app.post("/gmail-addon/contextual", gmailAddonContextual);
app.post("/gmail-addon/actions/quick-add", gmailAddonQuickAdd);
app.post("/gmail-addon/actions/add-from-message", gmailAddonAddFromMessage);
app.post("/gmail-addon/actions/toggle", gmailAddonToggle);
app.post("/gmail-addon/actions/undo-add", gmailAddonUndoAdd);
app.post("/gmail-addon/actions/refresh", gmailAddonRefresh);

// Todo routes
app.post("/todos/smart", smartCreate);
app.post("/todos/sync", syncTodos);
app.get("/todos", listTodos);
app.get("/todos/:id", getTodo);
// Link processing — deterministic, no AI.
app.post("/todos/:id/process", processTodo);
// A link's menu: Show as URL, Remove.
app.post("/todos/:id/urls", createTodoUrl);
app.patch("/todos/:id/urls/:urlId", updateTodoUrl);
app.delete("/todos/:id/urls/:urlId", deleteTodoUrl);

// List routes
app.get("/lists", getLists);
app.post("/lists", createList);
app.patch("/lists/:id", updateList);
app.delete("/lists/:id", deleteList);

// User routes
app.get("/users/me", getMe);
app.patch("/users/me", updateMe);
app.delete("/users/me", deleteMe);
// The personal API token, managed from web Settings.
app.get("/users/me/api-token", getApiToken);
app.post("/users/me/api-token", createApiToken);
app.delete("/users/me/api-token", deleteApiToken);

app.delete("/users/me/gmail", disconnectGmail);

// Public read-only API, v1. Only grows; a breaking change ships as /v2.
app.get("/v1/lists", v1Lists);
app.get("/v1/lists/:id", v1List);
app.get("/v1/lists/:id/todos", v1ListTodos);
app.get("/v1/todos/:id", v1Todo);

// Admin endpoints
app.get("/admin/users", listUsers);
app.delete("/admin/users/:id", deleteUserAsAdmin);

// In-app feedback → issue in the private inbox repo
app.post("/feedback", submitFeedback);

// Catch-all for unhandled throws in route handlers. Hono's default onError
// swallows these into a bare 500 that never reaches Sentry (withSentry only
// wraps the outer fetch handler), so route bugs stay invisible — capture them
// here and return the structured error envelope clients expect.
app.onError((err, c) => {
  // Intentional HTTP exceptions carry their own status/response — pass them
  // through untouched rather than reporting them as server errors.
  if (err instanceof HTTPException) {
    return err.getResponse();
  }
  Sentry.captureException(err, {
    tags: { area: "api", path: c.req.path, method: c.req.method },
  });
  return apiError(c, "internal_error");
});

const handler: ExportedHandler<Env["Bindings"]> = {
  fetch: app.fetch,
  async scheduled(_event, env): Promise<void> {
    // One `now` for every attempt, so a retry still sweeps the users whose
    // midnight hour the original run was for. The sweep is idempotent: a
    // re-run only moves todos that are still due to move.
    const now = new Date();
    try {
      await withRetry(() => runListSweep(getDb(env.DB), env, now));
    } catch (error) {
      Sentry.captureException(error, {
        tags: { area: "cron-list-sweep" },
      });
    }
    // Its own try, so a failure here doesn't stop the sweep, or vice versa.
    try {
      await deleteExpiredTombstones(getDb(env.DB), now);
    } catch (error) {
      Sentry.captureException(error, {
        tags: { area: "cron-tombstone-cleanup" },
      });
    }
  },
};

export default Sentry.withSentry<Env["Bindings"]>(
  (env) => ({
    dsn: env.SENTRY_DSN,
    environment: env.ENVIRONMENT ?? "production",
    tracesSampleRate: 0.1,
    beforeSend,
  }),
  handler,
);
