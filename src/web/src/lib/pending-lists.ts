/**
 * Temp ids for lists still being created, so an add or a move aimed at one
 * waits for the real id instead of sending `temp-…` to the API, which
 * refuses it (NYLON-IMPOSSIBLE-WEB-D). The logic is in `pending-ids.ts`,
 * shared with todos.
 */

import { createPendingIds } from "./pending-ids";

/** A todo aimed at a list whose create failed; that create has toasted. */
export class ListNotSavedError extends Error {
  constructor() {
    super("The list wasn't saved");
    this.name = "ListNotSavedError";
  }
}

const lists = createPendingIds("list", () => new ListNotSavedError());

export const isTempListId = lists.isTemp;
export const listCreateStarted = lists.started;
export const listCreateSaved = lists.saved;
export const listCreateFailed = lists.failed;
export const savedListId = lists.savedId;
export const resolveListId = lists.resolve;
