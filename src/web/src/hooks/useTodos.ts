import { useAuth } from "@clerk/tanstack-react-start";
import { createInitialTodo, toDueDay } from "@nylon-impossible/shared";
import { nextDueDate } from "@nylon-impossible/shared/recurrence";
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import { useEffect } from "react";
import { useWebSocketSync } from "@/hooks/useWebSocket";
import { updateAppBadge } from "@/lib/badge";
import { API_URL } from "@/lib/config";
import {
  ListNotSavedError,
  resolveListId,
  savedListId,
} from "@/lib/pending-lists";
import {
  resolveTodoId,
  savedTodoId,
  TodoNotSavedError,
  todoCreateFailed,
  todoCreateSaved,
  todoCreateStarted,
} from "@/lib/pending-todos";
import { Sentry } from "@/lib/sentry";
import { apiErrorFrom, messageFromError, toast } from "@/lib/toast";
import {
  createTodo,
  deleteTodo,
  deleteTodoUrl,
  getTodos,
  updateTodo,
  updateTodoUrlPreview,
} from "@/server/todos";
import type {
  CreateTodoInput,
  SerializedTodoUrl,
  TodoWithUrls,
  UpdateTodoInput,
} from "@/types/database";

const TODOS_QUERY_KEY = ["todos"];

/**
 * Aimed at a list or todo whose create failed: that create has already
 * toasted, and its rollback has taken the row away.
 */
function createFailedFirst(err: unknown): boolean {
  return err instanceof ListNotSavedError || err instanceof TodoNotSavedError;
}

/**
 * The stand-in, with what's been done to it since it went in (checked,
 * edited, moved, a link added) laid over the saved todo, so the swap doesn't
 * undo a change that's still waiting on this create to send.
 */
function keepEdits(
  saved: TodoWithUrls,
  original: TodoWithUrls,
  current: TodoWithUrls,
): TodoWithUrls {
  const merged: Record<string, unknown> = { ...saved };
  for (const key of Object.keys(current) as (keyof TodoWithUrls)[]) {
    if (key === "id" || key === "urls") continue;
    if (current[key] !== original[key]) merged[key] = current[key];
  }
  const added = current.urls
    .filter((url) => !original.urls.some((o) => o.id === url.id))
    .map((url) => ({ ...url, todoId: saved.id }));
  return {
    ...(merged as unknown as TodoWithUrls),
    urls: [...saved.urls, ...added],
  };
}

/**
 * Swap a create's stand-in for what was saved, straight away, so the new
 * row has its real id before the refetch lands. Subtasks added under it
 * while it saved follow it to its real id.
 */
function swapInSaved(
  todos: TodoWithUrls[] | undefined,
  original: TodoWithUrls,
  saved: TodoWithUrls[],
): TodoWithUrls[] | undefined {
  const current = todos?.find((todo) => todo.id === original.id);
  if (!todos || !current) return todos;
  const [first, ...rest] = saved;
  const replacement = first
    ? [keepEdits(first, original, current), ...rest]
    : [];
  const savedIds = new Set(saved.map((todo) => todo.id));
  return todos
    .filter((todo) => !savedIds.has(todo.id))
    .flatMap((todo) => {
      if (todo.id === original.id) return replacement;
      if (first && todo.parentId === original.id) {
        return [{ ...todo, parentId: first.id }];
      }
      return [todo];
    });
}

/** Your todos: what `useTodos` reads, and what the board's loader prefetches. */
export const todosQuery = queryOptions<TodoWithUrls[]>({
  queryKey: TODOS_QUERY_KEY,
  queryFn: () => getTodos(),
});

export function useTodos() {
  const queryClient = useQueryClient();
  const query = useQuery(todosQuery);

  // Keep the app badge in sync with the visible cache. Recomputed whenever
  // the data changes (post-sync / post-mutation) and on tab visibility change
  // so the badge crosses the day boundary even without a sync.
  useEffect(() => {
    if (query.data) updateAppBadge(query.data);
  }, [query.data]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      const data = queryClient.getQueryData<TodoWithUrls[]>(TODOS_QUERY_KEY);
      if (data) updateAppBadge(data);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [queryClient]);

  return query;
}

export function useCreateTodo() {
  const queryClient = useQueryClient();
  const { notifyChanged } = useWebSocketSync();
  const { userId } = useAuth();

  return useMutation({
    mutationFn: async (input: CreateTodoInput) =>
      createTodo({
        data: {
          ...input,
          listId: await resolveListId(input.listId),
          // A subtask of a todo that's still saving waits for its real id.
          ...(input.parentId && {
            parentId: await resolveTodoId(input.parentId),
          }),
        },
      }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: TODOS_QUERY_KEY });
      const previousTodos =
        queryClient.getQueryData<TodoWithUrls[]>(TODOS_QUERY_KEY);

      const optimisticTodo: TodoWithUrls = {
        id: `temp-${crypto.randomUUID()}`,
        userId: userId ?? "",
        parentId: input.parentId ? savedTodoId(input.parentId) : null,
        // Caller-supplied (each list column's "+ New Todo" passes its own
        // listId; the `n` shortcut passes the Today list). Falls back to ""
        // only if omitted — resolved for real once the server responds.
        listId: savedListId(input.listId ?? ""),
        listEnteredAt: new Date().toISOString(),
        title: input.title,
        titleFromLink: false,
        notes: input.notes ?? null,
        completed: false,
        completedAt: null,
        // Use the caller's explicit position when given (e.g. a subtask inserted
        // at the top of its parent's list) so the optimistic row lands in the
        // right place; otherwise a placeholder replaced when onSettled invalidates.
        position: input.position ?? "a0",
        dueDate: input.dueDate?.toISOString() ?? null,
        recurrence: input.recurrence ?? null,
        pinned: false,
        sticky: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        urls: [],
      };

      // A change aimed at the new todo before it's saved waits on this.
      todoCreateStarted(optimisticTodo.id);
      queryClient.setQueryData<TodoWithUrls[]>(TODOS_QUERY_KEY, [
        optimisticTodo,
        ...(previousTodos ?? []),
      ]);

      return {
        previousTodos,
        optimisticId: optimisticTodo.id,
        optimisticTodo,
      };
    },
    onError: (_err, _variables, context) => {
      // Aimed at a list or parent whose create failed: that create has
      // already said so.
      if (!createFailedFirst(_err)) {
        Sentry.captureException(_err, { tags: { mutation: "createTodo" } });
        toast.error(messageFromError(_err, "Couldn’t add the todo"));
      }
      if (!context) {
        return;
      }
      todoCreateFailed(context.optimisticId);

      // The parent's own rollback has run; restoring this snapshot would
      // bring the parent back, so only take this row out.
      if (
        context.previousTodos !== undefined &&
        !(_err instanceof TodoNotSavedError)
      ) {
        // Restore the previous cache state when it existed
        queryClient.setQueryData(TODOS_QUERY_KEY, context.previousTodos);
        return;
      }

      if (context.optimisticId) {
        // No previous cache: remove the optimistic entry we added
        queryClient.setQueryData<TodoWithUrls[] | undefined>(
          TODOS_QUERY_KEY,
          (current) =>
            current?.filter((todo) => todo.id !== context.optimisticId) ??
            current,
        );
      }
    },
    onSuccess: (created, _input, context) => {
      if (context) {
        queryClient.setQueryData<TodoWithUrls[] | undefined>(
          TODOS_QUERY_KEY,
          (current) => swapInSaved(current, context.optimisticTodo, [created]),
        );
        todoCreateSaved(context.optimisticId, created.id);
      }
      // Only notify other clients when the create actually succeeded
      notifyChanged();
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: TODOS_QUERY_KEY });
    },
  });
}

const UPDATE_TODO_MUTATION_KEY = ["todos", "update"] as const;
const DELETE_TODO_MUTATION_KEY = ["todos", "delete"] as const;

/** The last save sent for each todo, by real id, settled either way. */
const savesInFlight = new Map<string, Promise<void>>();

/**
 * Sends `send` once the todo's previous save has settled, so two saves of one
 * todo reach the server in the order they were made and the last one wins
 * (#892). The server writes without a version check. A failed save still
 * lets the next one go; other todos' saves don't wait.
 */
function afterPreviousSave<T>(id: string, send: () => Promise<T>): Promise<T> {
  const previous = savesInFlight.get(id) ?? Promise.resolve();
  const result = previous.then(send);
  const settled = result.then(
    () => {},
    () => {},
  );
  savesInFlight.set(id, settled);
  settled.then(() => {
    if (savesInFlight.get(id) === settled) savesInFlight.delete(id);
  });
  return result;
}

export function useUpdateTodo() {
  const queryClient = useQueryClient();
  const { notifyChanged } = useWebSocketSync();

  return useMutation({
    mutationKey: UPDATE_TODO_MUTATION_KEY,
    mutationFn: async ({
      id,
      input,
      after,
    }: {
      id: string;
      input: UpdateTodoInput;
      /** A save this one must follow: Undo restores a subtask after its parent. */
      after?: Promise<unknown>;
    }) => {
      await after?.catch(() => {});
      // A todo that's still saving: wait for its real id. Saves waiting on
      // the same create resume in the order they were made.
      const realId = await resolveTodoId(id);
      return afterPreviousSave(realId, async () =>
        updateTodo({
          data: {
            id: realId,
            input:
              input.listId === undefined
                ? input
                : { ...input, listId: await resolveListId(input.listId) },
          },
        }),
      );
    },
    onMutate: async ({ id: given, input }) => {
      // Cancel outgoing refetches
      await queryClient.cancelQueries({ queryKey: TODOS_QUERY_KEY });
      // The row may have swapped its temp id for the real one already.
      const id = savedTodoId(given);

      // Snapshot previous value
      const previousTodos =
        queryClient.getQueryData<TodoWithUrls[]>(TODOS_QUERY_KEY);

      // Optimistically update
      if (previousTodos) {
        queryClient.setQueryData<TodoWithUrls[]>(
          TODOS_QUERY_KEY,
          previousTodos.map((todo) => {
            // Completion cascade: toggling a parent optimistically toggles its
            // subtasks, mirroring the server. Subtasks never recur, so this is a
            // plain flip.
            if (
              todo.parentId === id &&
              input.completed !== undefined &&
              todo.completed !== input.completed
            ) {
              return { ...todo, completed: input.completed };
            }
            if (todo.id !== id) return todo;
            // Build optimistic update, converting Date to ISO string
            const merged: TodoWithUrls = {
              ...todo,
              ...(input.title !== undefined && { title: input.title }),
              ...(input.notes !== undefined && { notes: input.notes }),
              ...(input.completed !== undefined && {
                completed: input.completed,
              }),
              ...(input.position !== undefined && { position: input.position }),
              ...(input.dueDate !== undefined && {
                dueDate: input.dueDate?.toISOString() ?? null,
              }),
              ...(input.recurrence !== undefined && {
                recurrence: input.recurrence,
              }),
              ...(input.completedAt !== undefined && {
                completedAt: input.completedAt?.toISOString() ?? null,
              }),
              ...(input.pinned !== undefined && {
                pinned: input.pinned,
                sticky: input.pinned,
              }),
              // A move lands in its new list straight away, rather than
              // waiting for the refetch (the phone's "Move to …" relies on it).
              ...(input.listId !== undefined && {
                listId: savedListId(input.listId),
              }),
            };
            // A move into another list restarts its time there, as the
            // server does, so This week's fade starts again at full ink.
            if (merged.listId !== todo.listId) {
              merged.listEnteredAt = new Date().toISOString();
            }
            // Optimistic recurrence advance: if this update marks a recurring
            // todo complete, roll dueDate forward, keep completed = false, and
            // stamp completedAt so it shows in Completed until local midnight.
            // Mirrors the server's canonical advance in updateTodo / syncTodos.
            const becameComplete = input.completed === true && !todo.completed;
            const anchor = merged.dueDate ? new Date(merged.dueDate) : null;
            if (becameComplete && merged.recurrence && anchor) {
              merged.completed = false;
              merged.completedAt = new Date().toISOString();
              merged.dueDate = toDueDay(
                nextDueDate(
                  merged.recurrence,
                  anchor,
                  new Date(),
                  Intl.DateTimeFormat().resolvedOptions().timeZone,
                ),
              ).toISOString();
            }
            if (becameComplete && merged.pinned) {
              merged.pinned = false;
            }
            return merged;
          }),
        );
      }

      return { previousTodos };
    },
    onError: (_err, _variables, context) => {
      // A move to a list, or a change to a todo, whose create failed: that
      // create has already said so.
      if (!createFailedFirst(_err)) {
        Sentry.captureException(_err, { tags: { mutation: "updateTodo" } });
        toast.error(messageFromError(_err, "Couldn’t save that change"));
      }
      // Rollback on error. A todo whose create failed has already gone with
      // that create's rollback; this snapshot would bring it back.
      if (context?.previousTodos && !(_err instanceof TodoNotSavedError)) {
        queryClient.setQueryData(TODOS_QUERY_KEY, context.previousTodos);
      }
    },
    onSettled: () => {
      // Refetch after the last save only: an earlier save's refetch reads the
      // server before the later one is written, and would put the older text
      // back (#892). The count includes this save, which is still pending,
      // and every other todo's save and any paused offline save, on purpose:
      // until those settle the optimistic cache is newer than the server, and
      // the last of them to settle (a paused one once it runs) refetches.
      if (
        queryClient.isMutating({ mutationKey: UPDATE_TODO_MUTATION_KEY }) === 1
      ) {
        queryClient.invalidateQueries({ queryKey: TODOS_QUERY_KEY });
      }
      notifyChanged();
    },
  });
}

/**
 * Toggle whether a URL shows its fetched preview (page title/description) or
 * just the raw URL. Optimistically flips the flag on the matching URL.
 */
export function useUpdateUrlPreview() {
  const queryClient = useQueryClient();
  const { notifyChanged } = useWebSocketSync();

  return useMutation({
    mutationFn: ({ id, showPreview }: { id: string; showPreview: boolean }) =>
      updateTodoUrlPreview({ data: { id, showPreview } }),
    onMutate: async ({ id, showPreview }) => {
      await queryClient.cancelQueries({ queryKey: TODOS_QUERY_KEY });
      const previousTodos =
        queryClient.getQueryData<TodoWithUrls[]>(TODOS_QUERY_KEY);

      if (previousTodos) {
        queryClient.setQueryData<TodoWithUrls[]>(
          TODOS_QUERY_KEY,
          previousTodos.map((todo) =>
            todo.urls.some((url) => url.id === id)
              ? {
                  ...todo,
                  urls: todo.urls.map((url) =>
                    url.id === id ? { ...url, showPreview } : url,
                  ),
                }
              : todo,
          ),
        );
      }

      return { previousTodos };
    },
    onError: (err, _vars, context) => {
      Sentry.captureException(err, { tags: { mutation: "updateUrlPreview" } });
      toast.error(messageFromError(err, "Couldn’t change the link"));
      if (context?.previousTodos) {
        queryClient.setQueryData(TODOS_QUERY_KEY, context.previousTodos);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: TODOS_QUERY_KEY });
      notifyChanged();
    },
  });
}

export function useDeleteTodo() {
  const queryClient = useQueryClient();
  const { notifyChanged } = useWebSocketSync();

  return useMutation({
    mutationKey: DELETE_TODO_MUTATION_KEY,
    mutationFn: async (id: string) =>
      deleteTodo({ data: await resolveTodoId(id) }),
    onMutate: async (given) => {
      const id = savedTodoId(given);
      // Cancel outgoing refetches
      await queryClient.cancelQueries({ queryKey: TODOS_QUERY_KEY });

      // Snapshot previous value
      const previousTodos =
        queryClient.getQueryData<TodoWithUrls[]>(TODOS_QUERY_KEY);

      // Optimistically remove
      if (previousTodos) {
        queryClient.setQueryData<TodoWithUrls[]>(
          TODOS_QUERY_KEY,
          previousTodos.filter((todo) => todo.id !== id),
        );
      }

      return { previousTodos };
    },
    onError: (_err, _variables, context) => {
      // A todo whose create failed: it's gone, and that create has toasted.
      if (_err instanceof TodoNotSavedError) return;
      Sentry.captureException(_err, { tags: { mutation: "deleteTodo" } });
      toast.error(messageFromError(_err, "Couldn’t delete the todo"));
      // Rollback on error
      if (context?.previousTodos) {
        queryClient.setQueryData(TODOS_QUERY_KEY, context.previousTodos);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: TODOS_QUERY_KEY });
      notifyChanged();
    },
  });
}

interface SmartCreateResponse {
  todos: TodoWithUrls[];
}

/**
 * The API's smart-create body. Each todo carries its links, but an older
 * Worker sent bare todos, and onSuccess puts these straight into the cache,
 * where every row reads `urls`. So don't trust it to be there.
 */
interface SmartCreateBody {
  todos: Array<Omit<TodoWithUrls, "urls"> & { urls?: TodoWithUrls["urls"] }>;
}

export interface SmartCreateInput {
  text: string;
  listId?: string;
  /**
   * The due day the composer parsed from the text (already stripped from
   * `text`). When set, or when `parseDate` is false, the server skips its own
   * typed-date parse so a dismissed "Due Fri ×" chip keeps the words.
   */
  dueDate?: Date | null;
  parseDate?: boolean;
}

/**
 * Hook to create todos via the smart create API endpoint.
 * Extracts URLs and titles from pasted text, splitting multiple lines into
 * separate todos.
 */
export function useSmartCreate() {
  const queryClient = useQueryClient();
  const { notifyChanged } = useWebSocketSync();
  const { getToken, userId } = useAuth();

  return useMutation({
    mutationFn: async ({
      text,
      listId,
      dueDate,
      parseDate,
    }: SmartCreateInput): Promise<SmartCreateResponse> => {
      // A list that's still saving: wait for its real id.
      listId = await resolveListId(listId);
      const token = await getToken();
      const response = await fetch(`${API_URL}/todos/smart`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          text,
          ...(listId && { listId }),
          ...(parseDate !== undefined && { parseDate }),
          ...(dueDate && { dueDate: dueDate.toISOString() }),
        }),
      });

      if (!response.ok) {
        throw await apiErrorFrom(response);
      }

      const body: SmartCreateBody = await response.json();
      return {
        todos: body.todos.map((todo) => ({ ...todo, urls: todo.urls ?? [] })),
      };
    },
    onMutate: async ({ text, listId, dueDate }) => {
      await queryClient.cancelQueries({ queryKey: TODOS_QUERY_KEY });
      const previousTodos =
        queryClient.getQueryData<TodoWithUrls[]>(TODOS_QUERY_KEY);

      // Prepend a single placeholder so the row appears instantly. Smart-create
      // may expand one line into several todos and rewrite the title/URLs, so
      // this is a stand-in, not patched in place: onSuccess swaps it for the
      // saved todos, and the onSettled refetch reconciles the rest. Position sorts before the current top-level minimum so
      // it lands at the top of the incomplete list, matching the server prepend.
      const minPosition = (previousTodos ?? [])
        .filter((t) => t.parentId == null && !t.completed)
        .reduce<string | null>(
          (min, t) => (min === null || t.position < min ? t.position : min),
          null,
        );

      // Built the way the API builds it (title, notes, links), with each link
      // pending, so the row shows them being fetched (and a bare link reads
      // "Check {domain}") from the start.
      const preview = createInitialTodo(text.trim());
      const now = new Date().toISOString();
      const id = `temp-${crypto.randomUUID()}`;
      const urlPositions = generateNKeysBetween(
        null,
        null,
        preview.urls.length,
      );

      const optimisticTodo: TodoWithUrls = {
        id,
        userId: userId ?? "",
        parentId: null,
        // Smart-create defaults to Today server-side when no listId is given;
        // the placeholder is reconciled wholesale by the onSettled refetch
        // regardless.
        listId: savedListId(listId ?? ""),
        listEnteredAt: now,
        title: preview.title,
        titleFromLink: false,
        notes: preview.notes,
        completed: false,
        completedAt: null,
        position: generateKeyBetween(null, minPosition),
        dueDate: dueDate?.toISOString() ?? null,
        recurrence: null,
        pinned: false,
        sticky: false,
        createdAt: now,
        updatedAt: now,
        urls: preview.urls.map((url, i) => ({
          id: `temp-${crypto.randomUUID()}`,
          todoId: id,
          url,
          title: null,
          description: null,
          siteName: null,
          favicon: null,
          image: null,
          showPreview: true,
          position: urlPositions[i],
          fetchStatus: "pending",
          fetchedAt: null,
          createdAt: now,
          updatedAt: now,
        })),
      };

      // A change aimed at the new todo before it's saved waits on this.
      todoCreateStarted(id);
      queryClient.setQueryData<TodoWithUrls[]>(TODOS_QUERY_KEY, [
        optimisticTodo,
        ...(previousTodos ?? []),
      ]);

      return {
        previousTodos,
        optimisticId: optimisticTodo.id,
        optimisticTodo,
      };
    },
    onError: (err, _text, context) => {
      if (!(err instanceof ListNotSavedError)) {
        Sentry.captureException(err, { tags: { mutation: "smartCreate" } });
      }
      if (context) todoCreateFailed(context.optimisticId);
      // Toasting is handled by the caller (TodoInput) which restores the input
      // text; here we just roll the cache back to before the optimistic insert.
      if (context?.previousTodos !== undefined) {
        queryClient.setQueryData(TODOS_QUERY_KEY, context.previousTodos);
        return;
      }
      if (context?.optimisticId) {
        queryClient.setQueryData<TodoWithUrls[] | undefined>(
          TODOS_QUERY_KEY,
          (current) =>
            current?.filter((todo) => todo.id !== context.optimisticId) ??
            current,
        );
      }
    },
    onSuccess: (data, _input, context) => {
      // Swap the stand-in for the saved todos straight away, so the new row
      // has its real id (to open it, or edit it) before the refetch lands.
      // The stand-in is the first line, so it becomes the first saved todo.
      if (context) {
        queryClient.setQueryData<TodoWithUrls[] | undefined>(
          TODOS_QUERY_KEY,
          (current) => swapInSaved(current, context.optimisticTodo, data.todos),
        );
        const [first] = data.todos;
        if (first) todoCreateSaved(context.optimisticId, first.id);
        else todoCreateFailed(context.optimisticId);
      }
      notifyChanged();
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: TODOS_QUERY_KEY });
    },
  });
}

/**
 * Hook to re-run link processing on a todo: attach any URLs in its text, fetch
 * what's behind them, and name the todo after what turned up if it's still
 * carrying a "Check {domain}" placeholder.
 *
 * Deliberately not an AI action — no model runs and it works with AI turned
 * off. It's the retry for a link whose fetch failed, and the way a todo
 * captured as a bare URL gets a real title. Results arrive via sync; the links
 * flip to pending server-side so the row shows a spinner meanwhile.
 */
export function useProcessTodo() {
  const queryClient = useQueryClient();
  const { notifyChanged } = useWebSocketSync();
  const { getToken } = useAuth();

  return useMutation({
    mutationFn: async (given: string) => {
      const todoId = await resolveTodoId(given);
      const token = await getToken();
      const response = await fetch(`${API_URL}/todos/${todoId}/process`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (!response.ok) {
        throw await apiErrorFrom(response);
      }

      return response.json() as Promise<{ status: string; links: number }>;
    },
    // No toast when there were no links to fetch: that only happens when
    // the link was removed after its menu opened, and the refetch drops it
    // from the card.
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: TODOS_QUERY_KEY });
      notifyChanged();
    },
    onError: (err) => {
      if (err instanceof TodoNotSavedError) return;
      Sentry.captureException(err, { tags: { mutation: "processTodo" } });
      toast.error(messageFromError(err, "Couldn’t retry the link"));
    },
  });
}

/** Remove one link from a todo, optimistically dropping it from the cache. */
export function useDeleteTodoUrl() {
  const queryClient = useQueryClient();
  const { notifyChanged } = useWebSocketSync();

  return useMutation({
    mutationFn: (id: string) => deleteTodoUrl({ data: id }),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: TODOS_QUERY_KEY });
      const previousTodos =
        queryClient.getQueryData<TodoWithUrls[]>(TODOS_QUERY_KEY);
      if (previousTodos) {
        queryClient.setQueryData<TodoWithUrls[]>(
          TODOS_QUERY_KEY,
          previousTodos.map((todo) =>
            todo.urls.some((url) => url.id === id)
              ? { ...todo, urls: todo.urls.filter((url) => url.id !== id) }
              : todo,
          ),
        );
      }
      return { previousTodos };
    },
    onError: (err, _id, context) => {
      Sentry.captureException(err, { tags: { mutation: "deleteTodoUrl" } });
      toast.error(messageFromError(err, "Couldn’t remove the link"));
      if (context?.previousTodos) {
        queryClient.setQueryData(TODOS_QUERY_KEY, context.previousTodos);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: TODOS_QUERY_KEY });
      notifyChanged();
    },
  });
}

/**
 * Add a link to a todo (the detail's "Paste a link" field). The card shows
 * straight away, pending, with "Fetching title…"; the API fetches the title
 * in the background and the next sync brings it in.
 */
export function useAddTodoUrl() {
  const queryClient = useQueryClient();
  const { notifyChanged } = useWebSocketSync();
  const { getToken } = useAuth();

  return useMutation({
    mutationFn: async ({
      todoId,
      url,
    }: {
      todoId: string;
      url: string;
    }): Promise<SerializedTodoUrl> => {
      // A todo that's still saving: wait for its real id.
      const id = await resolveTodoId(todoId);
      const token = await getToken();
      const response = await fetch(`${API_URL}/todos/${id}/urls`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ url }),
      });
      if (!response.ok) throw await apiErrorFrom(response);
      return response.json();
    },
    onMutate: async ({ todoId: given, url }) => {
      const todoId = savedTodoId(given);
      await queryClient.cancelQueries({ queryKey: TODOS_QUERY_KEY });
      const previousTodos =
        queryClient.getQueryData<TodoWithUrls[]>(TODOS_QUERY_KEY);
      const now = new Date().toISOString();
      if (previousTodos) {
        queryClient.setQueryData<TodoWithUrls[]>(
          TODOS_QUERY_KEY,
          previousTodos.map((todo) => {
            if (todo.id !== todoId) return todo;
            const last = todo.urls.reduce<string | null>(
              (hi, u) => (hi === null || u.position > hi ? u.position : hi),
              null,
            );
            const pending: SerializedTodoUrl = {
              id: `temp-${crypto.randomUUID()}`,
              todoId,
              url,
              title: null,
              description: null,
              siteName: null,
              favicon: null,
              image: null,
              showPreview: true,
              position: generateKeyBetween(last, null),
              fetchStatus: "pending",
              fetchedAt: null,
              createdAt: now,
              updatedAt: now,
            };
            return { ...todo, urls: [...todo.urls, pending] };
          }),
        );
      }
      return { previousTodos };
    },
    onError: (err, _input, context) => {
      // A todo whose create failed: it's gone, and that create has toasted.
      if (err instanceof TodoNotSavedError) return;
      Sentry.captureException(err, { tags: { mutation: "addTodoUrl" } });
      toast.error(messageFromError(err, "Couldn’t add the link"));
      if (context?.previousTodos) {
        queryClient.setQueryData(TODOS_QUERY_KEY, context.previousTodos);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: TODOS_QUERY_KEY });
      notifyChanged();
    },
  });
}
