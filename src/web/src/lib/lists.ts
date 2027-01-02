import { chunkForD1 } from "@nylon-impossible/shared/d1";
import { demoSeedRows, SYSTEM_LISTS } from "@nylon-impossible/shared/demo-seed";
import { and, eq, getTableColumns } from "drizzle-orm";
import { generateNKeysBetween } from "fractional-indexing";
import type { DbClient } from "./db";
import { lists, todos, todoUrls } from "./schema";

// Every column a row can bind, so a batch of them fits D1's cap.
const TODO_PARAMS = Object.keys(getTableColumns(todos)).length;
const TODO_URL_PARAMS = Object.keys(getTableColumns(todoUrls)).length;

/**
 * Seed the system lists (Today/This week/Someday) for a user, if
 * they don't already exist. Web-only signups create their user row via
 * `ensureUserExists` rather than the API worker's `sync.ts` — this is the
 * matching provisioning step for that path, so a web-only user always has
 * somewhere for `todos.listId` to point.
 *
 * Returns the newly-created lists, or `null` if they already existed — lets
 * the caller seed demo todos exactly once, the same "did this call actually
 * insert" signal the API worker's `ensureUser` uses.
 */
export async function ensureSystemLists(
  db: DbClient,
  userId: string,
): Promise<{ id: string; systemKind: string }[] | null> {
  const [existing] = await db
    .select({ id: lists.id })
    .from(lists)
    .where(and(eq(lists.userId, userId), eq(lists.systemKind, "today")));
  if (existing) return null;

  // A new user's first page load fires several server functions at once, and
  // each can pass the check above before any of them inserts. The unique index
  // on (user_id, system_kind) lets only one insert win; the rest no-op and
  // return null, so demo todos are still seeded once.
  const positions = generateNKeysBetween(null, null, SYSTEM_LISTS.length);
  const inserted = await db
    .insert(lists)
    .values(
      SYSTEM_LISTS.map(({ name, systemKind }, i) => ({
        userId,
        name,
        kind: "system" as const,
        systemKind,
        position: positions[i],
      })),
    )
    .onConflictDoNothing()
    .returning({ id: lists.id, systemKind: lists.systemKind });
  if (inserted.length === 0) return null;
  // systemKind is nullable on the column (custom lists have none), but every
  // row inserted above is one of SYSTEM_LISTS, which always sets it.
  return inserted.map((l) => ({
    id: l.id,
    systemKind: l.systemKind as string,
  }));
}

/**
 * Insert the demo todos (and any attached link previews) for a
 * just-provisioned non-production account. The rows come from the shared
 * `demoSeedRows`, the same ones the API worker's `ensureUser` inserts.
 */
export async function seedDemoTodos(
  db: DbClient,
  userId: string,
  systemLists: { id: string; systemKind: string }[],
): Promise<void> {
  const rows = demoSeedRows(userId, systemLists, new Date());
  for (const batch of chunkForD1(rows.todos, TODO_PARAMS)) {
    await db.insert(todos).values(batch);
  }
  for (const batch of chunkForD1(rows.todoUrls, TODO_URL_PARAMS)) {
    await db.insert(todoUrls).values(batch);
  }
}
