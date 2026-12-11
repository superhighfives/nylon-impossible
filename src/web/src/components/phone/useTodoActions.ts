import {
  TIME_LIST_NAMES_IN_SENTENCE,
  toDueDay,
} from "@nylon-impossible/shared";
import {
  nextDueDate,
  placementForDueDate,
} from "@nylon-impossible/shared/recurrence";
import { generateKeyBetween } from "fractional-indexing";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDeleteList } from "@/hooks/useLists";
import { useDeleteTodo, useUpdateTodo } from "@/hooks/useTodos";
import { savedTodoId } from "@/lib/pending-todos";
import { toast } from "@/lib/toast";
import type {
  SerializedList,
  TodoWithUrls,
  UpdateTodoInput,
} from "@/types/database";
import { dueLabel, plural } from "./model";
import {
  createUndoHistory,
  type UndoEntry,
  type UndoOutcome,
} from "./undoHistory";

/** How long a checked row holds, filled, before it collapses. */
export const DONE_HOLD_MS = 400;
/** Matches the row's collapse transition (`--n-duration-base`). */
export const DONE_COLLAPSE_MS = 220;
/** How long "Done · Undo" (and the other undo toasts) stay up. */
export const UNDO_TOAST_MS = 5000;

type Timer = ReturnType<typeof setTimeout>;

const PLACEMENT_NAMES = {
  today: "Today",
  thisWeek: "This week",
  someday: "Someday",
} as const;

/**
 * One toast at a time on the phone: a new one replaces whatever's showing,
 * so its action is always the one on screen. The action closes the toast.
 */
export function showActionToast(
  text: string,
  label: string,
  run: () => void,
  timeout = UNDO_TOAST_MS,
) {
  toast.dismiss();
  const id = toast.success(text, {
    timeout,
    actionProps: {
      children: label,
      onClick: () => {
        toast.dismiss(id);
        run();
      },
    },
  });
  return id;
}

/** "Done · Undo", "Moved to this week · Undo", "Deleted · Undo" … */
export function showUndoToast(text: string, undo: () => void) {
  return showActionToast(text, "Undo", undo);
}

/**
 * `set` with `id` in or out. A todo still saving is the same todo under its
 * temp id and its real one, so either takes out the other.
 */
function withId(set: ReadonlySet<string>, id: string, on: boolean) {
  const saved = savedTodoId(id);
  const next = new Set([...set].filter((s) => savedTodoId(s) !== saved));
  if (on) next.add(saved);
  return next;
}

/** `set` with each temp id that's since been saved turned into the real one. */
function asSaved(set: ReadonlySet<string>): ReadonlySet<string> {
  return [...set].some((id) => savedTodoId(id) !== id)
    ? new Set([...set].map(savedTodoId))
    : set;
}

/**
 * A timer's key with any temp todo id that's since been saved made real.
 *
 * Timer keys are `:`-joined segments, `<action>:<id>` with an optional
 * `:<phase>` (`done:<id>`, `done:<id>:collapse`, `delete:<id>`,
 * `delete-list:<id>`). Ids never contain `:` (temp ids are `temp-<uuid>`),
 * so each segment is swapped whole and only when it's a saved temp id.
 * A new key must keep that shape, or `cancel` can't match it across the save.
 */
export function savedKey(key: string) {
  return key.split(":").map(savedTodoId).join(":");
}

/**
 * Everything a phone row can do to a todo, with the timing the spec asks for:
 *
 * - **Done then gone**: the checkbox fills, the row holds ~400ms, collapses,
 *   then the completion is sent and "Done · Undo" shows for 5s. A repeating
 *   todo's due day rolls forward and the server re-places it by that date, so
 *   the toast says when it's next and, if it left, which list it went to.
 *   Checking again during the hold cancels before anything is sent.
 * - **Delete** hides the row at once and only deletes when the Undo toast
 *   expires, so Undo needs no re-create. The delete commits on that schedule
 *   even if a later toast replaces this one (one toast at a time). Undo after
 *   the delete was already sent says "Already deleted".
 * - **Delete list** works the same way: the list and its todos hide at once,
 *   and the list is deleted (its todos with it) when the toast expires.
 * - **Move** and **Pin** are instant, with Undo for moves.
 * - **History**: every action with an Undo toast goes into an undo history
 *   (`undoHistory.ts`), so the wide board's `z` steps back through the last
 *   20 and ⇧Z forward again. The toast's own Undo is the same as `z`: it's
 *   always for the newest action. A delete leaves the history once it's sent.
 *
 * Pending timers are flushed (committed) on unmount and when the page is
 * hidden, so leaving the app mid-hold never drops a completion or delete.
 */
export function useTodoActions({
  timeZone,
  listName,
  listInSentence,
  allTodos,
  lists,
  onMoved,
}: {
  timeZone: string;
  listName: (listId: string) => string;
  /** The name inside a toast: "Moved to this week", "Moved to Groceries". */
  listInSentence: (listId: string) => string;
  allTodos: TodoWithUrls[];
  /** Every list, so a redone list delete can tell the list has gone. */
  lists?: SerializedList[];
  /** After any move, quiet ones included: where it went. */
  onMoved?: (listId: string) => void;
}) {
  const updateTodo = useUpdateTodo();
  const deleteTodo = useDeleteTodo();
  const deleteList = useDeleteList();
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [collapsing, setCollapsing] = useState<ReadonlySet<string>>(new Set());
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [hiddenLists, setHiddenLists] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const pending = useRef(
    new Map<string, { timer: Timer; commit: () => void }>(),
  );
  const todosRef = useRef(allTodos);
  todosRef.current = allTodos;
  const listsRef = useRef(lists);
  listsRef.current = lists;
  const [history] = useState(createUndoHistory);

  const update = updateTodo.mutate;
  const updateAsync = updateTodo.mutateAsync;
  const removeAsync = deleteTodo.mutateAsync;
  const removeListAsync = deleteList.mutateAsync;

  // `key` follows the shape described at `savedKey`.
  const schedule = useCallback(
    (key: string, delay: number, commit: () => void) => {
      const timer = setTimeout(() => {
        pending.current.delete(key);
        commit();
      }, delay);
      pending.current.set(key, { timer, commit });
    },
    [],
  );

  const cancel = useCallback((key: string) => {
    // Scheduled under a temp id, cancelled under the real one once the
    // create has returned (or the other way round).
    const found = pending.current.has(key)
      ? key
      : [...pending.current.keys()].find((k) => savedKey(k) === savedKey(key));
    const entry = found && pending.current.get(found);
    if (!found || !entry) return false;
    clearTimeout(entry.timer);
    pending.current.delete(found);
    return true;
  }, []);

  useEffect(() => {
    const flush = () => {
      for (const { timer, commit } of pending.current.values()) {
        clearTimeout(timer);
        commit();
      }
      pending.current.clear();
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  /** Run `change` on a todo that still exists; false if it's been deleted. */
  const ifTodo = useCallback((id: string, change: () => void) => {
    // Recorded under a temp id, the todo may have its real one by now.
    const saved = savedTodoId(id);
    if (!todosRef.current.some((t) => t.id === saved)) return false;
    change();
    return true;
  }, []);

  /**
   * Put an action into the history and show its toast, whose Undo is the
   * same as `z`. One that's already left the history (a delete sent while
   * the toast was up) says so instead.
   */
  const record = useCallback(
    (entry: UndoEntry) => {
      history.push(entry);
      showUndoToast(entry.text, () => {
        if (history.undo(entry)?.kind === "gone") {
          toast.info("Already deleted");
        }
      });
    },
    [history],
  );

  /** `z` and ⇧Z: "Undone: Done", "Redone: Moved to this week". */
  const announce = useCallback((word: string, outcome: UndoOutcome) => {
    if (!outcome) return false;
    toast.dismiss();
    if (outcome.kind === "gone") toast.info("Already deleted");
    else {
      toast.success(`${word}: ${outcome.entry.text}`, {
        timeout: UNDO_TOAST_MS,
      });
    }
    return true;
  }, []);

  /** Reverse the newest action in the history. Returns whether there was one. */
  const undo = useCallback(
    () => announce("Undone", history.undo()),
    [announce, history],
  );

  /** Re-apply the most recently undone action. */
  const redo = useCallback(
    () => announce("Redone", history.redo()),
    [announce, history],
  );

  /** Top of a list's open rows — where moved and restored todos land. */
  const topPosition = useCallback((listId: string) => {
    const min = todosRef.current
      .filter((t) => t.listId === listId && t.parentId == null && !t.completed)
      .reduce<string | null>(
        (lo, t) => (lo === null || t.position < lo ? t.position : lo),
        null,
      );
    return generateKeyBetween(null, min);
  }, []);

  const complete = useCallback(
    (todo: TodoWithUrls) => {
      const key = `done:${todo.id}`;
      // A second press during the hold is an undo before anything was sent.
      if (cancel(key) || cancel(`${key}:collapse`)) {
        setChecked((s) => withId(s, todo.id, false));
        setCollapsing((s) => withId(s, todo.id, false));
        return;
      }
      setChecked((s) => withId(s, todo.id, true));
      const repeats = !!todo.recurrence && !!todo.dueDate;

      if (repeats) {
        schedule(key, DONE_HOLD_MS, () => {
          setChecked((s) => withId(s, todo.id, false));
          update({ id: todo.id, input: { completed: true } });
          const now = new Date();
          const next = toDueDay(
            nextDueDate(
              // biome-ignore lint/style/noNonNullAssertion: `repeats` checked both
              todo.recurrence!,
              // biome-ignore lint/style/noNonNullAssertion: `repeats` checked both
              new Date(todo.dueDate!),
              now,
              timeZone,
            ),
          );
          const undo: UpdateTodoInput = {
            completedAt: null,
            // biome-ignore lint/style/noNonNullAssertion: `repeats` checked both
            dueDate: new Date(todo.dueDate!),
            listId: todo.listId,
          };
          if (todo.pinned) undo.pinned = true;
          // The server places the next occurrence by its due date, so the
          // row may leave this list. Say where it went when it does.
          const placement = placementForDueDate(next, now, timeZone);
          const where =
            PLACEMENT_NAMES[placement] === listName(todo.listId)
              ? ""
              : `, in ${TIME_LIST_NAMES_IN_SENTENCE[placement]}`;
          record({
            text: `Done · next ${dueLabel(next, now, timeZone).text}${where}`,
            undo: () =>
              ifTodo(todo.id, () => update({ id: todo.id, input: undo })),
            redo: () =>
              ifTodo(todo.id, () =>
                update({ id: todo.id, input: { completed: true } }),
              ),
          });
        });
        return;
      }

      schedule(key, DONE_HOLD_MS, () => {
        setCollapsing((s) => withId(s, todo.id, true));
        schedule(`${key}:collapse`, DONE_COLLAPSE_MS, () => {
          // Reopening the parent reopens all its subtasks on the server, so
          // Undo closes again the ones that were done before Done, once the
          // parent has saved. One reopened since (the detail sheet keeps no
          // history) stays open.
          const doneBefore = todosRef.current
            .filter((t) => t.parentId === todo.id && t.completed)
            .map((t) => t.id);
          update({ id: todo.id, input: { completed: true } });
          setChecked((s) => withId(s, todo.id, false));
          setCollapsing((s) => withId(s, todo.id, false));
          const undo: UpdateTodoInput = {
            completed: false,
            position: todo.position,
          };
          if (todo.pinned) undo.pinned = true;
          record({
            text: "Done",
            undo: () =>
              ifTodo(todo.id, () => {
                const parent = updateAsync({ id: todo.id, input: undo });
                // The mutation reports its own failure.
                parent.catch(() => {});
                const stillDone = todosRef.current.filter(
                  (t) => t.completed && doneBefore.includes(t.id),
                );
                for (const { id } of stillDone) {
                  update({ id, input: { completed: true }, after: parent });
                }
              }),
            redo: () =>
              ifTodo(todo.id, () =>
                update({ id: todo.id, input: { completed: true } }),
              ),
          });
        });
      });
    },
    [cancel, ifTodo, listName, record, schedule, timeZone, update, updateAsync],
  );

  const move = useCallback(
    (
      todo: TodoWithUrls,
      listId: string,
      // `name`: for a list too new to be in the cache yet. `onUndo`: after
      // an Undo has put it back. `onRedo`: after a Redo has moved it again.
      // `onFailed`: after a move the server refused has been rolled back.
      {
        quiet = false,
        name,
        onUndo,
        onRedo,
        onFailed,
      }: {
        quiet?: boolean;
        name?: string;
        onUndo?: () => void;
        onRedo?: () => void;
        onFailed?: () => void;
      } = {},
    ) => {
      if (todo.listId === listId) return;
      const from = { listId: todo.listId, position: todo.position };
      const send = () => {
        // The promise, not mutate's per-call onError: that runs only for the
        // latest call, so a refused move pressed before another would be lost.
        updateAsync({
          id: todo.id,
          input: { listId, position: topPosition(listId) },
        }).catch(() => onFailed?.());
        onMoved?.(listId);
      };
      send();
      // The detail sheet shows the new list on its chip; no toast needed.
      if (quiet) return;
      record({
        text: `Moved to ${name ?? listInSentence(listId)}`,
        undo: () =>
          ifTodo(todo.id, () => {
            update({ id: todo.id, input: from });
            onUndo?.();
          }),
        redo: () =>
          ifTodo(todo.id, () => {
            send();
            onRedo?.();
          }),
      });
    },
    [ifTodo, listInSentence, record, topPosition, update, updateAsync, onMoved],
  );

  const togglePin = useCallback(
    (todo: TodoWithUrls) => {
      update({ id: todo.id, input: { pinned: !todo.pinned } });
    },
    [update],
  );

  const destroy = useCallback(
    (todo: TodoWithUrls) => {
      const key = `delete:${todo.id}`;
      // Hidden now, sent when the toast's 5s are up (a Redo starts a fresh
      // 5s). Once sent it leaves the history: there's no bringing it back.
      const hide = () => {
        setHidden((s) => withId(s, todo.id, true));
        schedule(key, UNDO_TOAST_MS, () => {
          history.drop(entry);
          // Un-hide when this delete's own promise settles. A per-call
          // onSettled is dropped once a later delete reuses the observer (or
          // the component unmounts), which left a failed delete's row hidden
          // (#894). The hook's onError still restores it and shows the toast.
          const unhide = () => setHidden((s) => withId(s, todo.id, false));
          removeAsync(todo.id).then(unhide, unhide);
        });
      };
      const entry: UndoEntry = {
        text: "Deleted",
        undo: () => {
          // Hiding the page flushes pending work, so the delete may already
          // be sent while its toast is still on screen. Say so, rather than
          // un-hiding a row that's gone.
          if (!cancel(key)) return false;
          setHidden((s) => withId(s, todo.id, false));
          return true;
        },
        redo: () => ifTodo(todo.id, hide),
      };
      hide();
      record(entry);
    },
    [cancel, history, ifTodo, record, removeAsync, schedule],
  );

  /** Delete one of your lists, and every todo in it, with Undo. */
  const destroyList = useCallback(
    (list: SerializedList) => {
      const key = `delete-list:${list.id}`;
      const count = todosRef.current.filter(
        (t) => t.listId === list.id && t.parentId == null,
      ).length;
      const hide = () => {
        setHiddenLists((s) => withId(s, list.id, true));
        schedule(key, UNDO_TOAST_MS, () => {
          history.drop(entry);
          // As in `destroy`: the promise settles even when a per-call
          // onSettled would be dropped.
          const unhide = () => setHiddenLists((s) => withId(s, list.id, false));
          removeListAsync(list.id).then(unhide, unhide);
        });
      };
      const entry: UndoEntry = {
        text:
          count > 0
            ? `Deleted “${list.name}” and ${plural(count, "todo")}`
            : `Deleted “${list.name}”`,
        undo: () => {
          if (!cancel(key)) return false;
          setHiddenLists((s) => withId(s, list.id, false));
          return true;
        },
        redo: () => {
          if (
            listsRef.current &&
            !listsRef.current.some((l) => l.id === list.id)
          ) {
            return false;
          }
          hide();
          return true;
        },
      };
      hide();
      record(entry);
    },
    [cancel, history, record, removeListAsync, schedule],
  );

  /** Done history: put a todo back in the list it was finished from. */
  const restore = useCallback(
    (todo: TodoWithUrls) => {
      const send = () =>
        update({
          id: todo.id,
          input: { completed: false, position: topPosition(todo.listId) },
        });
      send();
      record({
        text: `Back in ${listInSentence(todo.listId)}`,
        undo: () =>
          ifTodo(todo.id, () =>
            update({ id: todo.id, input: { completed: true } }),
          ),
        redo: () => ifTodo(todo.id, send),
      });
    },
    [ifTodo, listInSentence, record, topPosition, update],
  );

  /**
   * Drag-and-drop: put a todo at an exact slot, in its own list or another.
   * A reorder within its list is its own feedback, so it has no toast. A
   * drop into another list says "Moved to this week", and its Undo puts the
   * todo back in its old list at its old position.
   */
  const place = useCallback(
    (todo: TodoWithUrls, listId: string, position: string) => {
      if (todo.listId === listId && todo.position === position) return;
      if (todo.listId === listId) {
        update({ id: todo.id, input: { position } });
        return;
      }
      const from = { listId: todo.listId, position: todo.position };
      const send = () => update({ id: todo.id, input: { listId, position } });
      send();
      record({
        text: `Moved to ${listInSentence(listId)}`,
        undo: () => ifTodo(todo.id, () => update({ id: todo.id, input: from })),
        redo: () => ifTodo(todo.id, send),
      });
    },
    [ifTodo, listInSentence, record, update],
  );

  /** Due… in the context menu. Clearing the day clears Repeat too. */
  const setDue = useCallback(
    (todo: TodoWithUrls, day: Date | null) => {
      update({
        id: todo.id,
        input: day ? { dueDate: day } : { dueDate: null, recurrence: null },
      });
    },
    [update],
  );

  /** Detail-sheet edits: saved the moment they're made. */
  const save = useCallback(
    (id: string, input: UpdateTodoInput) => update({ id, input }),
    [update],
  );

  // A row checked (or hidden) while it saved keeps its state once the
  // create swaps in its real id. Recomputed when the todos change, which is
  // when that swap lands.
  // biome-ignore lint/correctness/useExhaustiveDependencies: allTodos is when savedTodoId's answer changes
  const shown = useMemo(
    () => ({
      checked: asSaved(checked),
      collapsing: asSaved(collapsing),
      hidden: asSaved(hidden),
    }),
    [checked, collapsing, hidden, allTodos],
  );

  return {
    ...shown,
    hiddenLists,
    complete,
    move,
    place,
    setDue,
    togglePin,
    destroy,
    destroyList,
    restore,
    save,
    undo,
    redo,
  };
}

export type TodoActions = ReturnType<typeof useTodoActions>;
