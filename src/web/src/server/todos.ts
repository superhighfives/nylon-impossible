/**
 * Server functions for todos using Effect for type-safe error handling
 */

import {
  getSystemListId,
  getUserTimezone,
} from "@nylon-impossible/shared/queries";
import {
  placementForDueDate,
  withRepeatDay,
} from "@nylon-impossible/shared/recurrence";
import {
  loadUrlsByTodoId,
  serializeTodo,
  serializeUrl,
} from "@nylon-impossible/shared/serialize";
import {
  cascadeCompletion,
  effectiveRecurrence,
  rollForward,
} from "@nylon-impossible/shared/todo-rules";
import { deleteTodos } from "@nylon-impossible/shared/tombstones";
import { createServerFn } from "@tanstack/react-start";
import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { Effect } from "effect";
import { generateKeyBetween } from "fractional-indexing";
import { TodoNotFoundError, ValidationError } from "@/lib/errors";
import { todos, todoUrls, userTitle } from "@/lib/schema";
import {
  dbTry,
  requireOwnedListId,
  runEffect,
  withAuthenticatedUser,
} from "@/lib/utils";
import {
  createTodoSchema,
  deleteTodoUrlSchema,
  updateTodoSchema,
  updateTodoUrlSchema,
} from "@/lib/validation";
import type {
  CreateTodoInput,
  TodoWithUrls,
  UpdateTodoInput,
} from "@/types/database";

/**
 * Get all todos for the authenticated user, including their URLs
 */
export const getTodos = createServerFn({ method: "GET" }).handler(async () => {
  const program = withAuthenticatedUser((user, db) =>
    Effect.gen(function* () {
      // Fetch all todos for the user
      const userTodos = yield* dbTry("getTodos", () =>
        db
          .select()
          .from(todos)
          .where(eq(todos.userId, user.id))
          .orderBy(asc(todos.position), desc(todos.createdAt)),
      );

      // Fetch all URLs for the user's todos
      const urlsByTodoId = yield* dbTry("getTodoUrls", () =>
        loadUrlsByTodoId(
          db,
          userTodos.map((t) => t.id),
        ),
      );

      yield* Effect.log(
        `Fetched ${userTodos.length} todos for user ${user.id}`,
      );

      // Return todos with their URLs
      return userTodos.map(
        (todo): TodoWithUrls => ({
          ...serializeTodo(todo),
          urls: (urlsByTodoId.get(todo.id.toLowerCase()) ?? []).map(
            serializeUrl,
          ),
        }),
      );
    }),
  );

  return runEffect(program);
});

/**
 * Create a new todo
 */
export const createTodo = createServerFn({ method: "POST" })
  .validator((input: CreateTodoInput) => {
    const result = createTodoSchema.safeParse(input);

    if (!result.success) {
      throw new ValidationError({
        errors: result.error.issues.map((e) => ({
          path: e.path.join("."),
          message: e.message,
        })),
      });
    }

    return result.data;
  })
  .handler(async (ctx) => {
    const validated = ctx.data;

    const program = withAuthenticatedUser((user, db) =>
      Effect.gen(function* () {
        const parentId = validated.parentId ?? null;
        // Subtasks are implicitly scoped to their parent's list — no
        // independent list membership. Top-level todos default to Today.
        let listId: string | null = null;
        if (parentId) {
          const parentTodo = yield* dbTry("getParentTodo", () =>
            db
              .select({
                id: todos.id,
                parentId: todos.parentId,
                listId: todos.listId,
              })
              .from(todos)
              .where(and(eq(todos.id, parentId), eq(todos.userId, user.id)))
              .limit(1)
              .get(),
          );
          if (!parentTodo || parentTodo.parentId !== null) {
            return yield* new ValidationError({
              errors: [
                {
                  path: "parentId",
                  message:
                    "parentId must reference one of the user's top-level todos",
                },
              ],
            });
          }
          listId = parentTodo.listId;
        } else if (validated.listId) {
          listId = yield* requireOwnedListId(
            db,
            user.id,
            validated.listId as string,
          );
        } else if (validated.recurrence && validated.dueDate) {
          // A new recurring todo (which always has a due date) is placed by
          // that due date's distance instead of defaulting to Today.
          listId = yield* dbTry("getPlacementList", async () =>
            getSystemListId(
              db,
              user.id,
              placementForDueDate(
                validated.dueDate as Date,
                new Date(),
                await getUserTimezone(db, user.id),
              ),
            ),
          );
        } else {
          listId = yield* dbTry("getTodayList", () =>
            getSystemListId(db, user.id, "today"),
          );
        }
        if (!listId) {
          return yield* new ValidationError({
            errors: [{ path: "listId", message: "No list found" }],
          });
        }

        // An explicit position wins (e.g. inserting a subtask at a specific
        // spot). Otherwise prepend: get the first position for fractional
        // indexing, scoped to the sibling group — top-level todos order among
        // themselves (parent_id IS NULL), subtasks among their siblings
        // (parent_id = parentId). New items land at the top on both web and iOS,
        // so the default here matches even though current callers always pass a
        // position.
        let position = validated.position;
        if (!position) {
          const firstTodo = yield* dbTry("getFirstTodo", () =>
            db
              .select({ position: todos.position })
              .from(todos)
              .where(
                and(
                  eq(todos.userId, user.id),
                  parentId
                    ? eq(todos.parentId, parentId)
                    : isNull(todos.parentId),
                ),
              )
              .orderBy(asc(todos.position))
              .limit(1)
              .get(),
          );

          position = generateKeyBetween(null, firstTodo?.position ?? null);
        }

        // Create todo
        const [newTodo] = yield* dbTry("createTodo", () =>
          db
            .insert(todos)
            .values({
              userId: user.id,
              parentId,
              listId,
              listEnteredAt: new Date(),
              title: validated.title,
              notes: validated.notes ?? null,
              position,
              completed: false,
              dueDate: validated.dueDate ?? null,
              // A subtask never recurs (recurrence is top-level only).
              recurrence:
                parentId || !validated.recurrence
                  ? null
                  : withRepeatDay(
                      validated.recurrence,
                      validated.dueDate ?? null,
                    ),
            })
            .returning(),
        );

        // Adding a subtask to a recurring parent clears the parent's recurrence
        // (mutually exclusive; the explicit subtask wins). isNotNull means we
        // only write when there's a recurrence to clear.
        if (parentId) {
          yield* dbTry("clearParentRecurrence", () =>
            db
              .update(todos)
              .set({ recurrence: null })
              .where(
                and(
                  eq(todos.id, parentId),
                  eq(todos.userId, user.id),
                  isNotNull(todos.recurrence),
                ),
              ),
          );
        }

        yield* Effect.log(`Created todo ${newTodo.id} for user ${user.id}`);

        // Shaped like a row from getTodos, so the client can put it straight
        // into the cache. A new todo has no links yet.
        return { ...serializeTodo(newTodo), urls: [] };
      }),
    );

    return runEffect(program);
  });

interface UpdateTodoParams {
  id: string;
  input: UpdateTodoInput;
}

/**
 * Update an existing todo
 */
export const updateTodo = createServerFn({ method: "POST" })
  .validator((data: UpdateTodoParams) => {
    return {
      id: data.id,
      input: updateTodoSchema.parse(data.input),
    };
  })
  .handler(async (ctx) => {
    const { id, input: validated } = ctx.data;

    const program = withAuthenticatedUser((user, db) =>
      Effect.gen(function* () {
        // Fetch existing row so we can server-canonically advance a recurring
        // todo when completion flips false → true. (Mirrors the api worker's
        // update handler.)
        const existing = yield* dbTry("getTodo", () =>
          db
            .select()
            .from(todos)
            .where(and(eq(todos.id, id), eq(todos.userId, user.id)))
            .get(),
        );
        if (!existing) {
          return yield* new TodoNotFoundError({ id });
        }

        // Build update object dynamically
        const updates: Record<string, unknown> = {};
        // A title the user chose replaces a fetched one for good (#891).
        if (validated.title !== undefined) {
          Object.assign(updates, userTitle(validated.title));
        }
        if (validated.notes !== undefined) updates.notes = validated.notes;
        if (validated.completed !== undefined)
          updates.completed = validated.completed;
        if (validated.position !== undefined)
          updates.position = validated.position;
        if (validated.dueDate !== undefined)
          updates.dueDate = validated.dueDate;
        // completedAt is client-set only to undo a completed repeat (null); a
        // normal completion stamps it server-side just below.
        if (validated.completedAt !== undefined)
          updates.completedAt = validated.completedAt;
        if (validated.pinned !== undefined) updates.pinned = validated.pinned;
        if (
          validated.listId !== undefined &&
          validated.listId !== existing.listId
        ) {
          const ownedListId = yield* requireOwnedListId(
            db,
            user.id,
            validated.listId as string,
          );
          updates.listId = ownedListId;
          updates.listEnteredAt = new Date();
        }

        // Recurrence and subtasks are mutually exclusive (server-side source of
        // truth). A patch without `recurrence` keeps the stored one.
        const recurrence = yield* dbTry("checkSubtasks", () =>
          effectiveRecurrence(
            db,
            user.id,
            existing,
            validated.recurrence !== undefined
              ? validated.recurrence
              : existing.recurrence,
            validated.dueDate !== undefined
              ? validated.dueDate
              : existing.dueDate,
          ),
        );
        // Store the repeat when the patch sets it, or when its day changed
        // (a due date moved off the schedule, or an old repeat without a day).
        if (
          validated.recurrence !== undefined ||
          recurrence?.day !== existing.recurrence?.day
        )
          updates.recurrence = recurrence;

        const now = new Date();
        const becameComplete =
          validated.completed === true && existing.completed === false;
        const anchor =
          validated.dueDate !== undefined
            ? validated.dueDate
            : existing.dueDate;
        // Completing a repeat doesn't persist as done: roll dueDate forward and
        // stamp completedAt so it reads as done (and can be undone) until local midnight.
        if (becameComplete && recurrence && anchor) {
          const timeZone = yield* dbTry("getUserTimezone", () =>
            getUserTimezone(db, user.id),
          );
          const next = yield* dbTry("getPlacementList", () =>
            rollForward(db, user.id, {
              recurrence,
              dueDate: anchor,
              now,
              timeZone,
            }),
          );
          updates.completed = false;
          updates.completedAt = next.completedAt;
          updates.dueDate = next.dueDate;
          // The new occurrence is placed by its due date's distance, per the
          // settled recurrence heuristic — unless the caller also explicitly
          // moved it in this same patch, which wins.
          if (
            validated.listId === undefined &&
            next.listId &&
            next.listId !== existing.listId
          ) {
            updates.listId = next.listId;
            updates.listEnteredAt = now;
          }
        }

        // Completing a pinned todo unpins it — it sorts as an ordinary
        // completed todo, not pinned.
        if (becameComplete && existing.pinned) updates.pinned = false;

        // Update todo with compound where clause for authorization
        const [result] = yield* dbTry("updateTodo", () =>
          db
            .update(todos)
            .set(updates)
            .where(and(eq(todos.id, id), eq(todos.userId, user.id)))
            .returning(),
        );

        if (!result) {
          return yield* new TodoNotFoundError({ id });
        }

        // Checking a top-level todo completes its subtasks; unchecking
        // reopens them.
        if (
          existing.parentId == null &&
          validated.completed !== undefined &&
          validated.completed !== existing.completed
        ) {
          const completed = validated.completed;
          yield* dbTry("cascadeSubtaskCompletion", () =>
            cascadeCompletion(db, user.id, id, completed, now),
          );
        }

        yield* Effect.log(`Updated todo ${id} for user ${user.id}`);

        return result;
      }),
    );

    return runEffect(program);
  });

/**
 * Delete a todo
 */
export const deleteTodo = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async (ctx) => {
    const id = ctx.data;

    const program = withAuthenticatedUser((user, db) =>
      Effect.gen(function* () {
        // Verify ownership first
        const existing = yield* dbTry("getTodo", () =>
          db
            .select({ userId: todos.userId })
            .from(todos)
            .where(eq(todos.id, id))
            .get(),
        );

        if (!existing || existing.userId !== user.id) {
          return yield* new TodoNotFoundError({ id });
        }

        // Delete the todo, leaving a tombstone so a device's older offline
        // edit can't bring it back through sync.
        yield* dbTry("deleteTodo", () =>
          deleteTodos(db, {
            userId: user.id,
            where: eq(todos.id, id),
            deletedAt: new Date(),
          }),
        );

        yield* Effect.log(`Deleted todo ${id} for user ${user.id}`);

        return { success: true };
      }),
    );

    return runEffect(program);
  });

/**
 * Toggle whether a URL's fetched preview (page title/description) is shown.
 * When showPreview is false, clients render just the raw URL.
 */
export const updateTodoUrlPreview = createServerFn({ method: "POST" })
  .validator((input: { id: string; showPreview: boolean }) =>
    updateTodoUrlSchema.parse(input),
  )
  .handler(async (ctx) => {
    const { id, showPreview } = ctx.data;

    const program = withAuthenticatedUser((user, db) =>
      Effect.gen(function* () {
        // Verify the URL exists and its parent todo belongs to the user.
        const existing = yield* dbTry("getTodoUrl", () =>
          db
            .select({
              urlId: todoUrls.id,
              todoId: todoUrls.todoId,
              userId: todos.userId,
            })
            .from(todoUrls)
            .innerJoin(todos, eq(todoUrls.todoId, todos.id))
            .where(eq(todoUrls.id, id))
            .get(),
        );

        if (!existing || existing.userId !== user.id) {
          return yield* new TodoNotFoundError({ id });
        }

        yield* dbTry("updateTodoUrlPreview", () =>
          db.update(todoUrls).set({ showPreview }).where(eq(todoUrls.id, id)),
        );

        // Bump the parent todo so other clients pull the change on next sync.
        yield* dbTry("touchTodoForUrl", () =>
          db
            .update(todos)
            .set({ updatedAt: new Date() })
            .where(eq(todos.id, existing.todoId)),
        );

        yield* Effect.log(
          `Updated URL ${id} showPreview=${showPreview} for user ${user.id}`,
        );

        return { success: true };
      }),
    );

    return runEffect(program);
  });

/**
 * Remove one link from a todo — the "Remove" item in a link card's menu.
 * Deletes the `todo_urls` row and bumps the parent so other clients pull the
 * change on their next sync.
 */
export const deleteTodoUrl = createServerFn({ method: "POST" })
  .validator((id: string) => deleteTodoUrlSchema.parse(id))
  .handler(async (ctx) => {
    const id = ctx.data;

    const program = withAuthenticatedUser((user, db) =>
      Effect.gen(function* () {
        const existing = yield* dbTry("getTodoUrl", () =>
          db
            .select({ todoId: todoUrls.todoId, userId: todos.userId })
            .from(todoUrls)
            .innerJoin(todos, eq(todoUrls.todoId, todos.id))
            .where(eq(todoUrls.id, id))
            .get(),
        );

        if (!existing || existing.userId !== user.id) {
          return yield* new TodoNotFoundError({ id });
        }

        yield* dbTry("deleteTodoUrl", () =>
          db.delete(todoUrls).where(eq(todoUrls.id, id)),
        );

        yield* dbTry("touchTodoForUrl", () =>
          db
            .update(todos)
            .set({ updatedAt: new Date() })
            .where(eq(todos.id, existing.todoId)),
        );

        return { success: true };
      }),
    );

    return runEffect(program);
  });
