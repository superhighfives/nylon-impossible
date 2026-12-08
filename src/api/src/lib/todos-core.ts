import { getUserTimezone } from "@nylon-impossible/shared/queries";
import {
  cascadeCompletion,
  effectiveRecurrence,
  rollForward,
} from "@nylon-impossible/shared/todo-rules";
import type { Env } from "../types";
import {
  and,
  asc,
  type Db,
  desc,
  eq,
  gte,
  isNull,
  lists,
  or,
  todos,
} from "./db";
import { notifySync } from "./notify-sync";

type Bindings = Env["Bindings"];

/**
 * The user's open, top-level todos across every list (system and custom), in
 * list order then item order. Used by the Gmail add-on homepage card, and by
 * anything else that needs the same "what's on my plate" view, so the two
 * can't drift. Excludes completed todos and subtasks (parentId IS NULL),
 * matching the top-level list shown on web/iOS — except, with `doneSince`,
 * todos finished since then, which keep their place (`completed` is true).
 * An ordinary completion only bumps `updatedAt` (`completedAt` is stamped
 * when a repeat rolls forward), so that's what the window reads.
 *
 * Ordered by `lists.position` first — system lists are seeded before any
 * custom list and keep lower positions, so this naturally sorts Today / This
 * Week / Someday ahead of custom lists in creation/reorder order — then by
 * pinned/position within each list, matching the web board's own ordering.
 */
export async function listOpenTodos(
  db: Db,
  userId: string,
  opts: { doneSince?: Date } = {},
) {
  const open = eq(todos.completed, false);
  return db
    .select({
      id: todos.id,
      title: todos.title,
      completed: todos.completed,
      position: todos.position,
      dueDate: todos.dueDate,
      pinned: todos.pinned,
      recurrence: todos.recurrence,
      listId: todos.listId,
      listName: lists.name,
    })
    .from(todos)
    .innerJoin(lists, eq(lists.id, todos.listId))
    .where(
      and(
        eq(todos.userId, userId),
        isNull(todos.parentId),
        opts.doneSince
          ? or(
              open,
              and(
                eq(todos.completed, true),
                gte(todos.updatedAt, opts.doneSince),
              ),
            )
          : open,
      ),
    )
    .orderBy(asc(lists.position), desc(todos.pinned), asc(todos.position));
}

/**
 * The user's lists in display order (system lists first, then custom),
 * trimmed to what the Gmail add-on needs: an id to write `listId` with and a
 * name for the quick-add dropdown / open-todos section headers.
 */
export async function listListsForUser(db: Db, userId: string) {
  return db
    .select({ id: lists.id, name: lists.name, systemKind: lists.systemKind })
    .from(lists)
    .where(eq(lists.userId, userId))
    .orderBy(asc(lists.position));
}

/**
 * Toggle a top-level todo's completed state, applying the server-canonical
 * rules the apps' sync shares:
 *   - a recurring todo being completed rolls its dueDate forward instead of
 *     persisting the completion (completed stays false, completedAt stamped),
 *   - completing a pinned todo unpins it,
 *   - completion cascades to subtasks.
 * Then pokes connected web/iOS clients to sync. Returns the updated row, or
 * null if the todo doesn't exist or isn't owned by `userId`.
 *
 * `expectedDueDate` is the due day of the occurrence the caller showed (the
 * Gmail card sends it for repeats). A completion then only writes while the
 * stored row is still that occurrence, open: a second tick for it, or a tick
 * on an old card after it was done or moved elsewhere, writes nothing, skips
 * the cascade and the sync poke, and returns the row as it is.
 */
export async function setTodoCompleted(
  db: Db,
  env: Bindings,
  userId: string,
  todoId: string,
  completed: boolean,
  opts: { expectedDueDate?: Date } = {},
): Promise<typeof todos.$inferSelect | null> {
  const [existing] = await db
    .select()
    .from(todos)
    .where(and(eq(todos.id, todoId), eq(todos.userId, userId)));

  if (!existing) return null;

  const now = new Date();
  const updates: Record<string, unknown> = { completed, updatedAt: now };

  const completingRow = completed === true && existing.completed === false;

  // The occurrence the caller showed is no longer the stored one: it was
  // already done (a repeat rolled on) or moved by hand. Nothing to complete.
  const { expectedDueDate } = opts;
  const guarded = completingRow && expectedDueDate !== undefined;
  if (guarded && existing.dueDate?.getTime() !== expectedDueDate.getTime()) {
    return existing;
  }

  // A recurring todo being completed advances its dueDate to the next
  // occurrence rather than persisting the completion.
  const recurrence = await effectiveRecurrence(
    db,
    userId,
    existing,
    existing.recurrence,
    existing.dueDate,
  );
  if (recurrence && recurrence.day !== existing.recurrence?.day) {
    updates.recurrence = recurrence;
  }
  if (completingRow && recurrence && existing.dueDate) {
    const next = await rollForward(db, userId, {
      recurrence,
      dueDate: existing.dueDate,
      now,
      timeZone: await getUserTimezone(db, userId),
    });
    updates.completed = false;
    updates.completedAt = next.completedAt;
    updates.dueDate = next.dueDate;
    if (next.listId && next.listId !== existing.listId) {
      updates.listId = next.listId;
      updates.listEnteredAt = now;
    }
  }

  // Completing a pinned todo unpins it — it sorts as an ordinary done todo.
  if (completingRow && existing.pinned) updates.pinned = false;

  const owned = and(eq(todos.id, todoId), eq(todos.userId, userId));
  if (guarded) {
    // Compare-and-set on the occurrence read above, so a request that moved
    // it on between the read and this write wins and this one writes nothing.
    const written = await db
      .update(todos)
      .set(updates)
      .where(
        and(
          owned,
          eq(todos.dueDate, expectedDueDate),
          eq(todos.completed, false),
        ),
      )
      .returning({ id: todos.id });
    if (written.length === 0) {
      const [current] = await db.select().from(todos).where(owned);
      return current ?? null;
    }
  } else {
    await db.update(todos).set(updates).where(owned);
  }

  if (existing.parentId == null && completed !== existing.completed) {
    await cascadeCompletion(db, userId, todoId, completed, now);
  }

  const [updated] = await db.select().from(todos).where(eq(todos.id, todoId));

  await notifySync(env, userId);

  return updated;
}
