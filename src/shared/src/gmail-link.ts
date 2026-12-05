import { eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { gmailAddonLinks, users } from "./schema";

/**
 * Either app's D1 client: the web's `drizzle(db, { schema })` and the API's
 * schema-less `drizzle(d1)` both fit.
 */
// biome-ignore lint/suspicious/noExplicitAny: any schema; only the tables imported here are used.
type D1Db = DrizzleD1Database<any>;

export interface GmailAddonLink {
  googleSub: string;
  clerkUserId: string;
  email: string;
}

/**
 * Record a link from the Gmail panel's "Connect Nylon" card (the web's
 * `connectGmailAddon`). Connecting again, or connecting a Google identity that
 * was bound to another account, re-points the link at this user. It also
 * clears `users.gmail_disconnected_at`, so after Disconnect Gmail, connecting
 * from the panel turns the email fast path back on. One batch, so the link
 * never lands without the flag cleared.
 */
export function recordGmailAddonLink(
  db: D1Db,
  { googleSub, clerkUserId, email }: GmailAddonLink,
) {
  return db.batch([
    db
      .insert(gmailAddonLinks)
      .values({ googleSub, clerkUserId, email })
      .onConflictDoUpdate({
        target: gmailAddonLinks.googleSub,
        set: { clerkUserId, email },
      }),
    db
      .update(users)
      .set({ gmailDisconnectedAt: null })
      .where(eq(users.id, clerkUserId)),
  ]);
}
