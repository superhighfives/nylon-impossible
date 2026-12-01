/**
 * A todo you've just added shows straight away under a `temp-` id, and
 * anything aimed at it before its create returns (a check, an edit, a
 * subtask, a link) would send that id to the API, which answers
 * TodoNotFoundError (#893). So the create registers its temp id here, and a
 * mutation aimed at the todo waits on it for the real id instead. The same
 * shape as `pending-lists.ts` (#783).
 *
 * Entries are kept after they settle: a stale reference (a timer, Undo,
 * Redo, an open sheet) can still turn the temp id into the real one.
 */

const TEMP_PREFIX = "temp-";

/** A change aimed at a todo whose create failed; that create has toasted. */
export class TodoNotSavedError extends Error {
  constructor() {
    super("The todo wasn't saved");
    this.name = "TodoNotSavedError";
  }
}

interface Pending {
  promise: Promise<string>;
  resolve: (id: string) => void;
  reject: (err: unknown) => void;
}

const pending = new Map<string, Pending>();
const saved = new Map<string, string>();

function isTempTodoId(id: string | undefined): id is string {
  return id?.startsWith(TEMP_PREFIX) ?? false;
}

/** Called by the todo's create as it puts the optimistic row in. */
export function todoCreateStarted(tempId: string): void {
  let resolve!: (id: string) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<string>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  // Nothing may be waiting; a failed create shouldn't surface on its own.
  promise.catch(() => {});
  pending.set(tempId, { promise, resolve, reject });
}

export function todoCreateSaved(tempId: string, id: string): void {
  saved.set(tempId, id);
  pending.get(tempId)?.resolve(id);
}

export function todoCreateFailed(tempId: string): void {
  pending.get(tempId)?.reject(new TodoNotSavedError());
}

/** The real id once the todo is saved, or the id as given. */
export function savedTodoId(id: string): string {
  return saved.get(id) ?? id;
}

/**
 * The id to send for `id`: itself when it's already real, otherwise the
 * real one once the todo's create returns. Rejects with TodoNotSavedError
 * if that create fails, so no `temp-` id ever reaches the API.
 */
export async function resolveTodoId(id: string): Promise<string>;
export async function resolveTodoId(
  id: string | undefined,
): Promise<string | undefined>;
export async function resolveTodoId(
  id: string | undefined,
): Promise<string | undefined> {
  if (!isTempTodoId(id)) return id;
  const known = saved.get(id);
  if (known) return known;
  const entry = pending.get(id);
  // Not one this page created, so there's no create to wait on; fail like
  // any other refused change rather than send it.
  if (!entry) throw new Error(`No pending create for todo ${id}`);
  return entry.promise;
}
