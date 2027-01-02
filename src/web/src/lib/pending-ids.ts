/**
 * Something you've just created shows straight away under a `temp-` id, and
 * anything aimed at it before its create returns would send that id to the
 * API, which refuses it. So the create registers its temp id here, and a
 * mutation aimed at it waits on it for the real id instead.
 *
 * Each call makes its own maps, so a todo's temp id and a list's never
 * resolve each other. Todos use it in `pending-todos.ts` (#893), lists in
 * `pending-lists.ts` (#783).
 *
 * Entries are kept after they settle: a stale reference (a timer, Undo,
 * Redo, an open sheet, a "View" toast) can still turn the temp id into the
 * real one.
 */

const TEMP_PREFIX = "temp-";

interface Pending {
  promise: Promise<string>;
  resolve: (id: string) => void;
  reject: (err: unknown) => void;
}

export interface PendingIds {
  isTemp(id: string | undefined): id is string;
  /** Called by the create as it puts the optimistic row in. */
  started(tempId: string): void;
  saved(tempId: string, id: string): void;
  failed(tempId: string): void;
  /** The real id once it's saved, or the id as given. */
  savedId(id: string): string;
  /**
   * The id to send for `id`: itself when it's already real, otherwise the
   * real one once the create returns. Rejects with the `notSaved` error if
   * that create fails, so no `temp-` id ever reaches the API.
   */
  resolve(id: string): Promise<string>;
  resolve(id: string | undefined): Promise<string | undefined>;
}

/**
 * @param kind names the thing in the error for an unknown temp id.
 * @param notSaved makes the error a waiter gets when the create fails; that
 *   create has toasted.
 */
export function createPendingIds(
  kind: string,
  notSaved: () => Error,
): PendingIds {
  const pending = new Map<string, Pending>();
  const savedIds = new Map<string, string>();

  function isTemp(id: string | undefined): id is string {
    return id?.startsWith(TEMP_PREFIX) ?? false;
  }

  function resolve(id: string): Promise<string>;
  function resolve(id: string | undefined): Promise<string | undefined>;
  async function resolve(id: string | undefined): Promise<string | undefined> {
    if (!isTemp(id)) return id;
    const known = savedIds.get(id);
    if (known) return known;
    const entry = pending.get(id);
    // Not one this page created, so there's no create to wait on; fail like
    // any other refused change rather than send it.
    if (!entry) throw new Error(`No pending create for ${kind} ${id}`);
    return entry.promise;
  }

  return {
    isTemp,
    started(tempId) {
      let resolveId!: (id: string) => void;
      let reject!: (err: unknown) => void;
      const promise = new Promise<string>((res, rej) => {
        resolveId = res;
        reject = rej;
      });
      // Nothing may be waiting; a failed create shouldn't surface on its own.
      promise.catch(() => {});
      pending.set(tempId, { promise, resolve: resolveId, reject });
    },
    saved(tempId, id) {
      savedIds.set(tempId, id);
      pending.get(tempId)?.resolve(id);
    },
    failed(tempId) {
      pending.get(tempId)?.reject(notSaved());
    },
    savedId(id) {
      return savedIds.get(id) ?? id;
    },
    resolve,
  };
}
