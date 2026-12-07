import { and, eq } from "drizzle-orm";
import { toDueDay } from "./due-date";
import { getSystemListId, type QueryDb } from "./queries";
import { nextDueDate, placementForDueDate, withRepeatDay } from "./recurrence";
import { type Recurrence, type Todo, todos } from "./schema";

/**
 * The server's rules for a todo's repeat and completion, shared by the API
 * (sync, v1, the Gmail add-on) and the web's `updateTodo`, so a change to one
 * rule reaches every client at once.
 */

/**
 * The recurrence a todo can actually hold: `candidate` with its day recorded
 * for `dueDate` (`withRepeatDay`, keeping the day the stored repeat had while
 * the due date is on its schedule), or null when the todo is a subtask or has
 * at least one child. Recurrence and subtasks are mutually exclusive, a
 * subtask never recurs and a todo with children can't recur, so an old or
 * direct client can't reach the illegal state. `dueDate` is the due date
 * being written, before any completion rolls it forward.
 */
export async function effectiveRecurrence(
  db: QueryDb,
  userId: string,
  existing: Pick<Todo, "id" | "parentId" | "recurrence">,
  candidate: Recurrence | null,
  dueDate: Date | null,
): Promise<Recurrence | null> {
  if (!candidate) return null;
  if (existing.parentId != null) return null;
  const [child] = await db
    .select({ id: todos.id })
    .from(todos)
    .where(and(eq(todos.parentId, existing.id), eq(todos.userId, userId)))
    .limit(1);
  return child ? null : withRepeatDay(candidate, dueDate, existing.recurrence);
}

/**
 * What completing a repeat writes instead of the completion: its due date
 * advanced to the next occurrence, `completedAt` stamped, and the system list
 * the new occurrence is placed in by that date's distance, per the settled
 * recurrence heuristic (null if the user has no such list). The caller keeps
 * `completed` false and decides whether `listId` applies. The time zone is
 * passed in so a caller can look it up once for many todos.
 */
export async function rollForward(
  db: QueryDb,
  userId: string,
  opts: { recurrence: Recurrence; dueDate: Date; now: Date; timeZone: string },
): Promise<{ dueDate: Date; completedAt: Date; listId: string | null }> {
  const { recurrence, now, timeZone } = opts;
  const dueDate = toDueDay(
    nextDueDate(recurrence, opts.dueDate, now, timeZone),
  );
  const listId = await getSystemListId(
    db,
    userId,
    placementForDueDate(dueDate, now, timeZone),
  );
  return { dueDate, completedAt: now, listId };
}

/**
 * Completion cascade: toggling a top-level todo's completed flag cascades to
 * its subtasks (checking completes them; unchecking reopens them). Subtasks
 * never recur, so completedAt stays untouched like ordinary completions.
 * Bumping updatedAt makes them appear in the next pull. The caller checks the
 * todo is top-level and its flag changed.
 */
export async function cascadeCompletion(
  db: QueryDb,
  userId: string,
  parentId: string,
  completed: boolean,
  updatedAt: Date,
) {
  await db
    .update(todos)
    .set({ completed, updatedAt })
    .where(and(eq(todos.parentId, parentId), eq(todos.userId, userId)));
}
