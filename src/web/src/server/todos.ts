/**
 * Server functions for todos using Effect for type-safe error handling
 */

import { toDueDay } from "@nylon-impossible/shared";
import {
  getSystemListId,
  getUserTimezone,
  verifyListOwnership,
} from "@nylon-impossible/shared/queries";
import {
  nextDueDate,
  placementForDueDate,
} from "@nylon-impossible/shared/recurrence";
import {
  loadUrlsByTodoId,
  serializeTodo,
  serializeUrl,
} from "@nylon-impossible/shared/serialize";
import { deleteTodos } from "@nylon-impossible/shared/tombstones";
import { createServerFn } from "@tanstack/react-start";
import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { Effect } from "effect";
import { generateKeyBetween } from "fractional-indexing";
import {
  DatabaseError,
  TodoNotFoundError,
  ValidationError,
} from "@/lib/errors";
import { todos, todoUrls, userTitle } from "@/lib/schema";
import { runEffect, withAuthenticatedUser } from "@/lib/utils";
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
      const userTodos = yield* Effect.tryPromise({
        try: () =>
          db
            .select()
            .from(todos)
            .where(eq(todos.userId, user.id))
            .orderBy(asc(todos.position), desc(todos.createdAt)),
        catch: (error) =>
          new DatabaseError({
            operation: "getTodos",
            cause: error,
          }),
      });

      // Fetch all URLs for the user's todos
      const urlsByTodoId = yield* Effect.tryPromise({
        try: () =>
          loadUrlsByTodoId(
            db,
            userTodos.map((t) => t.id),
          ),
        catch: (error) =>
          new DatabaseError({
            operation: "getTodoUrls",
            cause: error,
          }),
      });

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
          const parentTodo = yield* Effect.tryPromise({
            try: () =>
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
            catch: (error) =>
              new DatabaseError({
                operation: "getParentTodo",
                cause: error,
              }),
          });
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
          // A client-supplied listId only ever passes a UUID-format check at
          // the request boundary — verify it belongs to this user before
          // writing it.
          listId = yield* Effect.tryPromise({
            try: () =>
              verifyListOwnership(db, user.id, validated.listId as string),
            catch: (error) =>
              new DatabaseError({
                operation: "verifyListOwnership",
                cause: error,
              }),
          });
          if (!listId) {
            return yield* new ValidationError({
              errors: [
                {
                  path: "listId",
                  message: "listId must reference one of your own lists",
                },
              ],
            });
          }
        } else if (validated.recurrence && validated.dueDate) {
          // A new recurring todo (which always has a due date) is placed by
          // that due date's distance instead of defaulting to Today.
          listId = yield* Effect.tryPromise({
            try: async () =>
              getSystemListId(
                db,
                user.id,
                placementForDueDate(
                  validated.dueDate as Date,
                  new Date(),
                  await getUserTimezone(db, user.id),
                ),
              ),
            catch: (error) =>
              new DatabaseError({
                operation: "getPlacementList",
                cause: error,
              }),
          });
        } else {
          listId = yield* Effect.tryPromise({
            try: () => getSystemListId(db, user.id, "today"),
            catch: (error) =>
              new DatabaseError({ operation: "getTodayList", cause: error }),
          });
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
          const firstTodo = yield* Effect.tryPromise({
            try: () =>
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
            catch: (error) =>
              new DatabaseError({
                operation: "getFirstTodo",
                cause: error,
              }),
          });

          position = generateKeyBetween(null, firstTodo?.position ?? null);
        }

        // Create todo
        const [newTodo] = yield* Effect.tryPromise({
          try: () =>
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
                recurrence: parentId ? null : (validated.recurrence ?? null),
              })
              .returning(),
          catch: (error) =>
            new DatabaseError({
              operation: "createTodo",
              cause: error,
            }),
        });

        // Adding a subtask to a recurring parent clears the parent's recurrence
        // (mutually exclusive; the explicit subtask wins). isNotNull means we
        // only write when there's a recurrence to clear.
        if (parentId) {
          yield* Effect.tryPromise({
            try: () =>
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
            catch: (error) =>
              new DatabaseError({
                operation: "clearParentRecurrence",
                cause: error,
              }),
          });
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
        const existing = yield* Effect.tryPromise({
          try: () =>
            db
              .select()
              .from(todos)
              .where(and(eq(todos.id, id), eq(todos.userId, user.id)))
              .get(),
          catch: (error) =>
            new DatabaseError({
              operation: "getTodo",
              cause: error,
            }),
        });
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
          // A client-supplied listId only ever passes a UUID-format check at
          // the request boundary — verify it belongs to this user before
          // writing it.
          const ownedListId = yield* Effect.tryPromise({
            try: () =>
              verifyListOwnership(db, user.id, validated.listId as string),
            catch: (error) =>
              new DatabaseError({
                operation: "verifyListOwnership",
                cause: error,
              }),
          });
          if (!ownedListId) {
            return yield* new ValidationError({
              errors: [
                {
                  path: "listId",
                  message: "listId must reference one of your own lists",
                },
              ],
            });
          }
          updates.listId = ownedListId;
          updates.listEnteredAt = new Date();
        }

        // Recurrence and subtasks are mutually exclusive (server-side source of
        // truth). A subtask never recurs, and a todo with children can't recur.
        let recurrence =
          validated.recurrence !== undefined
            ? validated.recurrence
            : existing.recurrence;
        if (recurrence) {
          const isSubtask = existing.parentId != null;
          const hasChildren = isSubtask
            ? false
            : !!(yield* Effect.tryPromise({
                try: () =>
                  db
                    .select({ id: todos.id })
                    .from(todos)
                    .where(
                      and(eq(todos.parentId, id), eq(todos.userId, user.id)),
                    )
                    .limit(1)
                    .get(),
                catch: (error) =>
                  new DatabaseError({
                    operation: "checkSubtasks",
                    cause: error,
                  }),
              }));
          if (isSubtask || hasChildren) recurrence = null;
        }
        if (validated.recurrence !== undefined) updates.recurrence = recurrence;

        const becameComplete =
          validated.completed === true && existing.completed === false;
        const anchor =
          validated.dueDate !== undefined
            ? validated.dueDate
            : existing.dueDate;
        // Completing a repeat doesn't persist as done: roll dueDate forward and
        // stamp completedAt so it reads as done (and can be undone) until local midnight.
        if (becameComplete && recurrence && anchor) {
          const now = new Date();
          const timeZone = yield* Effect.tryPromise({
            try: () => getUserTimezone(db, user.id),
            catch: (error) =>
              new DatabaseError({ operation: "getUserTimezone", cause: error }),
          });
          const nextDue = toDueDay(
            nextDueDate(recurrence, anchor, now, timeZone),
          );
          updates.completed = false;
          updates.completedAt = now;
          updates.dueDate = nextDue;
          // The new occurrence is placed by its due date's distance, per the
          // settled recurrence heuristic — unless the caller also explicitly
          // moved it in this same patch, which wins.
          if (validated.listId === undefined) {
            const placementListId = yield* Effect.tryPromise({
              try: () =>
                getSystemListId(
                  db,
                  user.id,
                  placementForDueDate(nextDue, now, timeZone),
                ),
              catch: (error) =>
                new DatabaseError({
                  operation: "getPlacementList",
                  cause: error,
                }),
            });
            if (placementListId && placementListId !== existing.listId) {
              updates.listId = placementListId;
              updates.listEnteredAt = now;
            }
          }
        }

        // Completing a pinned todo unpins it — it sorts as an ordinary
        // completed todo, not pinned.
        if (becameComplete && existing.pinned) updates.pinned = false;

        // Update todo with compound where clause for authorization
        const [result] = yield* Effect.tryPromise({
          try: () =>
            db
              .update(todos)
              .set(updates)
              .where(and(eq(todos.id, id), eq(todos.userId, user.id)))
              .returning(),
          catch: (error) =>
            new DatabaseError({
              operation: "updateTodo",
              cause: error,
            }),
        });

        if (!result) {
          return yield* new TodoNotFoundError({ id });
        }

        // Completion cascade: toggling a top-level todo's completed flag cascades
        // to its subtasks (checking completes them; unchecking reopens them).
        // Subtasks never recur, so completedAt stays null like ordinary
        // completions ($onUpdate bumps updatedAt so they re-sync).
        if (
          existing.parentId == null &&
          validated.completed !== undefined &&
          validated.completed !== existing.completed
        ) {
          yield* Effect.tryPromise({
            try: () =>
              db
                .update(todos)
                .set({ completed: validated.completed })
                .where(and(eq(todos.parentId, id), eq(todos.userId, user.id))),
            catch: (error) =>
              new DatabaseError({
                operation: "cascadeSubtaskCompletion",
                cause: error,
              }),
          });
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
        const existing = yield* Effect.tryPromise({
          try: () =>
            db
              .select({ userId: todos.userId })
              .from(todos)
              .where(eq(todos.id, id))
              .get(),
          catch: (error) =>
            new DatabaseError({
              operation: "getTodo",
              cause: error,
            }),
        });

        if (!existing || existing.userId !== user.id) {
          return yield* new TodoNotFoundError({ id });
        }

        // Delete the todo, leaving a tombstone so a device's older offline
        // edit can't bring it back through sync.
        yield* Effect.tryPromise({
          try: () =>
            deleteTodos(db, {
              userId: user.id,
              where: eq(todos.id, id),
              deletedAt: new Date(),
            }),
          catch: (error) =>
            new DatabaseError({
              operation: "deleteTodo",
              cause: error,
            }),
        });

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
        const existing = yield* Effect.tryPromise({
          try: () =>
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
          catch: (error) =>
            new DatabaseError({ operation: "getTodoUrl", cause: error }),
        });

        if (!existing || existing.userId !== user.id) {
          return yield* new TodoNotFoundError({ id });
        }

        yield* Effect.tryPromise({
          try: () =>
            db.update(todoUrls).set({ showPreview }).where(eq(todoUrls.id, id)),
          catch: (error) =>
            new DatabaseError({
              operation: "updateTodoUrlPreview",
              cause: error,
            }),
        });

        // Bump the parent todo so other clients pull the change on next sync.
        yield* Effect.tryPromise({
          try: () =>
            db
              .update(todos)
              .set({ updatedAt: new Date() })
              .where(eq(todos.id, existing.todoId)),
          catch: (error) =>
            new DatabaseError({ operation: "touchTodoForUrl", cause: error }),
        });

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
        const existing = yield* Effect.tryPromise({
          try: () =>
            db
              .select({ todoId: todoUrls.todoId, userId: todos.userId })
              .from(todoUrls)
              .innerJoin(todos, eq(todoUrls.todoId, todos.id))
              .where(eq(todoUrls.id, id))
              .get(),
          catch: (error) =>
            new DatabaseError({ operation: "getTodoUrl", cause: error }),
        });

        if (!existing || existing.userId !== user.id) {
          return yield* new TodoNotFoundError({ id });
        }

        yield* Effect.tryPromise({
          try: () => db.delete(todoUrls).where(eq(todoUrls.id, id)),
          catch: (error) =>
            new DatabaseError({ operation: "deleteTodoUrl", cause: error }),
        });

        yield* Effect.tryPromise({
          try: () =>
            db
              .update(todos)
              .set({ updatedAt: new Date() })
              .where(eq(todos.id, existing.todoId)),
          catch: (error) =>
            new DatabaseError({ operation: "touchTodoForUrl", cause: error }),
        });

        return { success: true };
      }),
    );

    return runEffect(program);
  });
