/**
 * #894: deferred deletes against the real useDeleteTodo / useDeleteList and a
 * real QueryClient. A second mutate() on the same observer detaches the first
 * mutation, so a per-call onSettled for the first never runs. That only shows
 * with TanStack's own MutationObserver, so the hooks aren't mocked here: only
 * the server functions and the WebSocket are.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "@/lib/toast";
import type { SerializedList, TodoWithUrls } from "@/types/database";

vi.mock("@/server/todos", () => ({
  getTodos: vi.fn(),
  createTodo: vi.fn(),
  updateTodo: vi.fn(),
  deleteTodo: vi.fn(),
  deleteTodoUrl: vi.fn(),
  updateTodoUrlPreview: vi.fn(),
}));

vi.mock("@/server/lists", () => ({
  getLists: vi.fn(),
  createList: vi.fn(),
  updateList: vi.fn(),
  deleteList: vi.fn(),
}));

vi.mock("@/hooks/useWebSocket", () => ({
  useWebSocketSync: () => ({ notifyChanged: vi.fn() }),
}));

import * as serverLists from "@/server/lists";
import * as serverTodos from "@/server/todos";
import { useTodoActions } from "../useTodoActions";
import { makeList, makeTodo, TZ } from "./fixtures";

const mockDeleteTodo = vi.mocked(serverTodos.deleteTodo);
const mockGetTodos = vi.mocked(serverTodos.getTodos);
const mockDeleteList = vi.mocked(serverLists.deleteList);
const mockGetLists = vi.mocked(serverLists.getLists);

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const todoA = makeTodo({ id: "todo-a", title: "Water the plants" });
const todoB = makeTodo({ id: "todo-b", title: "Call the bank" });
const listA = makeList("list-a", "Groceries", null, "a0");
const listB = makeList("list-b", "Studio", null, "a1");

function setup() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  queryClient.setQueryData<TodoWithUrls[]>(["todos"], [todoA, todoB]);
  queryClient.setQueryData<SerializedList[]>(["lists"], [listA, listB]);
  function Wrapper({ children }: { children: ReactNode }) {
    return createElement(
      QueryClientProvider,
      { client: queryClient },
      children,
    );
  }
  const hook = renderHook(
    () =>
      useTodoActions({
        timeZone: TZ,
        listName: () => "List",
        listInSentence: () => "List",
        allTodos: [todoA, todoB],
        lists: [listA, listB],
      }),
    { wrapper: Wrapper },
  );
  return { queryClient, ...hook };
}

/** Hiding the page sends every delete still waiting on its toast. */
function flush() {
  act(() => {
    window.dispatchEvent(new Event("pagehide"));
  });
}

describe("useTodoActions: deferred deletes that overlap", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // The refetches after each delete never land, so the cache shows only
    // what the hooks' onMutate / onError put there.
    mockGetTodos.mockReturnValue(new Promise(() => {}));
    mockGetLists.mockReturnValue(new Promise(() => {}));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows a todo whose delete failed, even when another delete was sent after it", async () => {
    const error = vi.spyOn(toast, "error");
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    mockDeleteTodo
      .mockReturnValueOnce(first.promise as never)
      .mockReturnValueOnce(second.promise as never);
    const { result } = setup();

    act(() => result.current.destroy(todoA));
    act(() => result.current.destroy(todoB));
    expect(result.current.hidden).toEqual(new Set(["todo-a", "todo-b"]));
    flush();
    await waitFor(() => expect(mockDeleteTodo).toHaveBeenCalledTimes(2));

    await act(async () => {
      first.reject(new Error("offline"));
    });

    await waitFor(() =>
      expect(error).toHaveBeenCalledWith("Couldn’t delete the todo"),
    );
    await waitFor(() =>
      expect(result.current.hidden.has("todo-a")).toBe(false),
    );

    // B's delete is still out, so B stays hidden until it settles.
    expect(result.current.hidden.has("todo-b")).toBe(true);
    await act(async () => {
      second.resolve({ success: true });
    });
    await waitFor(() => expect(result.current.hidden.size).toBe(0));
  });

  it("shows a list whose delete failed, even when another delete was sent after it", async () => {
    const error = vi.spyOn(toast, "error");
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    mockDeleteList
      .mockReturnValueOnce(first.promise as never)
      .mockReturnValueOnce(second.promise as never);
    const { result } = setup();

    act(() => result.current.destroyList(listA));
    act(() => result.current.destroyList(listB));
    expect(result.current.hiddenLists).toEqual(new Set(["list-a", "list-b"]));
    flush();
    await waitFor(() => expect(mockDeleteList).toHaveBeenCalledTimes(2));

    await act(async () => {
      first.reject(new Error("offline"));
    });

    await waitFor(() =>
      expect(error).toHaveBeenCalledWith("Couldn’t delete the list"),
    );
    await waitFor(() =>
      expect(result.current.hiddenLists.has("list-a")).toBe(false),
    );
  });

  it("keeps both todos gone when both deletes succeed", async () => {
    const error = vi.spyOn(toast, "error");
    mockDeleteTodo.mockResolvedValue({ success: true } as never);
    const { queryClient, result } = setup();

    act(() => result.current.destroy(todoA));
    act(() => result.current.destroy(todoB));
    flush();
    await waitFor(() => expect(mockDeleteTodo).toHaveBeenCalledTimes(2));

    await waitFor(() => expect(result.current.hidden.size).toBe(0));
    expect(queryClient.getQueryData<TodoWithUrls[]>(["todos"])).toEqual([]);
    expect(error).not.toHaveBeenCalled();
  });
});
