import { and, eq, inArray, lt, or, type SQL, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { todos, todoTombstones } from "./schema";

/**
 * Either app's D1 client: the web's `drizzle(db, { schema })` and the API's
 * schema-less `drizzle(d1)` both fit.
 */
// biome-ignore lint/suspicious/noExplicitAny: any schema; only the tables imported here are used.
type D1Db = DrizzleD1Database<any>;

/** How long a tombstone is kept. A device offline for longer can bring a todo back. */
export const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;

export interface TodoSelection {
  userId: string;
  /** Picks the todos being deleted, beside `user_id = userId`. */
  where: SQL | undefined;
  /** The delete's time: a change at or before it can't re-create the todo. */
  deletedAt: Date;
}

/**
 * The insert that tombstones every one of the user's todos `where` picks, and
 * their subtasks (which the `parent_id` FK cascade deletes with them). An
 * existing tombstone keeps the later time. Run it in the same `db.batch` as
 * the delete, before it, so one never lands without the other.
 */
export function tombstoneTodos(
  db: D1Db,
  { userId, where, deletedAt }: TodoSelection,
) {
  const picked = db
    .select({ id: todos.id })
    .from(todos)
    .where(and(eq(todos.userId, userId), where));
  // `timestamp` columns hold whole seconds, as drizzle writes them.
  const deletedAtSeconds = Math.floor(deletedAt.getTime() / 1000);
  return db
    .insert(todoTombstones)
    .select(
      db
        .select({
          todoId: todos.id,
          userId: todos.userId,
          deletedAt: sql<number>`${deletedAtSeconds}`.as("deleted_at"),
        })
        .from(todos)
        .where(
          and(
            eq(todos.userId, userId),
            or(inArray(todos.id, picked), inArray(todos.parentId, picked)),
          ),
        ),
    )
    .onConflictDoUpdate({
      target: todoTombstones.todoId,
      set: {
        deletedAt: sql`max(${todoTombstones.deletedAt}, excluded.deleted_at)`,
      },
    });
}

/**
 * Delete the user's todos `where` picks, tombstoning each (and its subtasks)
 * in the same batch. Returns the ids of the todos it deleted, not counting
 * subtasks; none means `where` matched nothing and nothing was written.
 */
export async function deleteTodos(
  db: D1Db,
  selection: TodoSelection,
): Promise<string[]> {
  const [, deleted] = await db.batch([
    tombstoneTodos(db, selection),
    db
      .delete(todos)
      .where(and(eq(todos.userId, selection.userId), selection.where))
      .returning({ id: todos.id }),
  ]);
  return deleted.map((row) => row.id);
}

/** Remove tombstones older than `TOMBSTONE_TTL_MS`. Run by the API's hourly cron. */
export async function deleteExpiredTombstones(db: D1Db, now: Date) {
  await db
    .delete(todoTombstones)
    .where(
      lt(todoTombstones.deletedAt, new Date(now.getTime() - TOMBSTONE_TTL_MS)),
    );
}
