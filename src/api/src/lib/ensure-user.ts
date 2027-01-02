import { chunkForD1 } from "@nylon-impossible/shared/d1";
import {
  DEMO_SEED_EMAILS,
  demoSeedRows,
  SYSTEM_LISTS,
} from "@nylon-impossible/shared/demo-seed";
import { getTableColumns } from "drizzle-orm";
import { generateNKeysBetween } from "fractional-indexing";
import type { Env } from "../types";
import { clerkClient } from "./clerk";
import { type Db, eq, lists, sql, todos, todoUrls, users } from "./db";

// Every column a row can bind, so a batch of them fits D1's cap.
const TODO_PARAMS = Object.keys(getTableColumns(todos)).length;
const TODO_URL_PARAMS = Object.keys(getTableColumns(todoUrls)).length;

/**
 * Ensure a `users` row exists for a verified Clerk identity, creating it — and
 * seeding the three system lists — from Clerk on first sight.
 *
 * This is the app's on-demand provisioning fallback for the Clerk signup
 * webhook. The webhook only fires in production, so previews and local dev never
 * receive it; previews additionally authenticate against the Clerk *development*
 * instance, whose user IDs never exist in a webhook-provisioned table. Running
 * this from any authed entry point that needs a row (sync, /users/me) keeps
 * those environments working. Previews use their own isolated D1, so this never
 * writes into the production users table.
 *
 * The user row and its system lists are written in one batch, so an account
 * never exists without its lists. An account that predates that (or was made
 * some other way) gets any missing system list back on its next call.
 *
 * Returns "email_conflict" when the Clerk email is already held by a *different*
 * account id (so this id legitimately still has no row); callers surface that as
 * a clean error rather than a downstream foreign-key crash.
 */
export async function ensureUser(
  env: Env["Bindings"],
  db: Db,
  userId: string,
): Promise<"ok" | "email_conflict"> {
  // One round trip: the user row, and how many system lists it has.
  const [existingUser] = await db
    .select({
      id: users.id,
      systemLists: sql<number>`(select count(*) from ${lists} where ${lists.userId} = ${users.id} and ${lists.systemKind} is not null)`,
    })
    .from(users)
    .where(eq(users.id, userId));
  if (existingUser) {
    // Repair, never seeding demo todos: the unique (user_id, system_kind)
    // index makes the insert fill only what's missing.
    if (existingUser.systemLists < SYSTEM_LISTS.length) {
      // db.batch wants a non-empty tuple.
      const [first, ...rest] = insertSystemLists(db, userId);
      await db.batch([first, ...rest]);
    }
    return "ok";
  }

  const clerkUser = await clerkClient(env).users.getUser(userId);
  const email = clerkUser.emailAddresses[0]?.emailAddress ?? "";

  // RETURNING tells us whether THIS call actually inserted the row. The
  // users.email unique index means the insert no-ops when the email already
  // belongs to a different auth id (or when Clerk gave us no email and a prior
  // emailless user already holds the ""). Knowing we inserted lets us seed the
  // demo todos exactly once — never again on a concurrent-provision race.
  //
  // The lists insert only writes when the user row exists, so an email
  // conflict writes nothing (and doesn't trip the lists.user_id foreign key),
  // and a concurrent provision that already wrote the lists no-ops on the
  // unique index. D1 runs a batch as one transaction.
  const [[inserted], ...listResults] = await db.batch([
    db
      .insert(users)
      .values({ id: userId, email })
      .onConflictDoNothing()
      .returning({ id: users.id }),
    ...insertSystemLists(db, userId),
  ]);
  const systemLists = listResults.flat();

  if (inserted) {
    if (
      env.ENVIRONMENT !== "production" &&
      DEMO_SEED_EMAILS.has(email.toLowerCase())
    ) {
      await seedDemoTodos(db, userId, systemLists);
    }
    return "ok";
  }

  // Insert no-op. Either a concurrent provision already created this exact user
  // (fine — proceed), or the email is owned by a *different* account id, in which
  // case this userId has no row.
  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, userId));
  return existing ? "ok" : "email_conflict";
}

// Insert whichever of the user's system lists are missing, one statement per
// list for a batch. Each selects from the user's own row, so it writes nothing
// when there's no user row, and the unique (user_id, system_kind) index makes
// it no-op when the list already exists. Each returns the list it wrote.
function insertSystemLists(db: Db, userId: string) {
  const positions = generateNKeysBetween(null, null, SYSTEM_LISTS.length);
  return SYSTEM_LISTS.map(({ name, systemKind }, i) =>
    db
      .insert(lists)
      // The builder's .getSQL(): drizzle's types reject the callback form.
      // The fields follow the lists table's column order; a column added
      // there makes SQLite reject this, which the ensureUser tests catch.
      .select(
        db
          .select({
            id: sql`${crypto.randomUUID()}`,
            userId: users.id,
            name: sql`${name}`,
            kind: sql`'system'`,
            systemKind: sql`${systemKind}`,
            position: sql`${positions[i]}`,
            columnHidden: sql`null`,
            createdAt: sql`unixepoch()`,
            updatedAt: sql`unixepoch()`,
          })
          .from(users)
          .where(eq(users.id, userId))
          .getSQL(),
      )
      .onConflictDoNothing()
      .returning({ id: lists.id, systemKind: lists.systemKind }),
  );
}

// Insert the demo todos (and any attached link previews) for a
// just-provisioned non-production account. The rows come from the shared
// `demoSeedRows`, the same ones the web worker's `seedDemoTodos` inserts.
async function seedDemoTodos(
  db: Db,
  userId: string,
  systemLists: { id: string; systemKind: string | null }[],
): Promise<void> {
  const rows = demoSeedRows(userId, systemLists, new Date());
  for (const batch of chunkForD1(rows.todos, TODO_PARAMS)) {
    await db.insert(todos).values(batch);
  }
  for (const batch of chunkForD1(rows.todoUrls, TODO_URL_PARAMS)) {
    await db.insert(todoUrls).values(batch);
  }
}
