import { describe, expect, it } from "vitest";
import { createPendingIds } from "../pending-ids";
import {
  ListNotSavedError,
  listCreateStarted,
  resolveListId,
  savedListId,
} from "../pending-lists";
import {
  resolveTodoId,
  savedTodoId,
  TodoNotSavedError,
  todoCreateFailed,
  todoCreateSaved,
  todoCreateStarted,
} from "../pending-todos";

describe("pending ids", () => {
  it("keeps a saved todo id out of the lists' map", async () => {
    const tempId = "temp-shared-saved";
    todoCreateStarted(tempId);
    todoCreateSaved(tempId, "todo-real");

    expect(savedTodoId(tempId)).toBe("todo-real");
    expect(savedListId(tempId)).toBe(tempId);
    await expect(resolveTodoId(tempId)).resolves.toBe("todo-real");
    await expect(resolveListId(tempId)).rejects.toThrow(
      `No pending create for list ${tempId}`,
    );
  });

  it("doesn't settle a list waiting on the same temp id as a todo", async () => {
    const tempId = "temp-shared-waiting";
    listCreateStarted(tempId);
    todoCreateStarted(tempId);
    const listWait = resolveListId(tempId);
    let settled = false;
    listWait.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );

    todoCreateSaved(tempId, "todo-real");
    await Promise.resolve();
    await Promise.resolve();

    expect(settled).toBe(false);
  });

  it("rejects a todo waiter with TodoNotSavedError, not ListNotSavedError", async () => {
    const tempId = "temp-todo-fails";
    todoCreateStarted(tempId);
    const wait = resolveTodoId(tempId);
    todoCreateFailed(tempId);

    const err = await wait.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TodoNotSavedError);
    expect(err).not.toBeInstanceOf(ListNotSavedError);
  });

  it("gives each factory its own maps", async () => {
    const a = createPendingIds("a", () => new Error("a"));
    const b = createPendingIds("b", () => new Error("b"));
    a.started("temp-1");
    a.saved("temp-1", "real-1");

    expect(a.savedId("temp-1")).toBe("real-1");
    expect(b.savedId("temp-1")).toBe("temp-1");
    await expect(b.resolve("temp-1")).rejects.toThrow(
      "No pending create for b temp-1",
    );
  });

  it("passes a real id or undefined straight through", async () => {
    await expect(resolveTodoId("real")).resolves.toBe("real");
    await expect(resolveListId(undefined)).resolves.toBeUndefined();
  });
});
