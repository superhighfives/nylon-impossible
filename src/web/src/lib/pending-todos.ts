/**
 * Temp ids for todos still being created, so a check, an edit, a subtask or
 * a link aimed at one waits for the real id instead of sending `temp-…` to
 * the API, which answers TodoNotFoundError (#893). The logic is in
 * `pending-ids.ts`, shared with lists.
 */

import { createPendingIds } from "./pending-ids";

/** A change aimed at a todo whose create failed; that create has toasted. */
export class TodoNotSavedError extends Error {
  constructor() {
    super("The todo wasn't saved");
    this.name = "TodoNotSavedError";
  }
}

const todos = createPendingIds("todo", () => new TodoNotSavedError());

export const todoCreateStarted = todos.started;
export const todoCreateSaved = todos.saved;
export const todoCreateFailed = todos.failed;
export const savedTodoId = todos.savedId;
export const resolveTodoId = todos.resolve;
