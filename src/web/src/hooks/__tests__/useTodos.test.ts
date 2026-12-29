import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { displayTitle, rowMeta } from "@/components/phone/model";
import { toast } from "@/lib/toast";
import type { TodoWithUrls } from "@/types/database";
import {
  useAddTodoUrl,
  useCreateTodo,
  useDeleteTodo,
  useDeleteTodoUrl,
  useProcessTodo,
  useSmartCreate,
  useTodos,
  useUpdateTodo,
  useUpdateUrlPreview,
} from "../useTodos";

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

vi.mock("@/server/todos", () => ({
  getTodos: vi.fn(),
  createTodo: vi.fn(),
  updateTodo: vi.fn(),
  deleteTodo: vi.fn(),
  deleteTodoUrl: vi.fn(),
  updateTodoUrlPreview: vi.fn(),
}));

vi.mock("@/hooks/useWebSocket", () => ({
  useWebSocketSync: () => ({ notifyChanged: vi.fn() }),
}));

vi.mock("@clerk/tanstack-react-start", () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue("test-token") }),
}));

// ---------------------------------------------------------------------------
// Typed access to mocked server functions
// ---------------------------------------------------------------------------

import * as serverTodos from "@/server/todos";

const mockGetTodos = vi.mocked(serverTodos.getTodos);
const mockCreateTodo = vi.mocked(serverTodos.createTodo);
const mockUpdateTodo = vi.mocked(serverTodos.updateTodo);
const mockDeleteTodo = vi.mocked(serverTodos.deleteTodo);
const mockDeleteTodoUrl = vi.mocked(serverTodos.deleteTodoUrl);
const mockUpdateTodoUrlPreview = vi.mocked(serverTodos.updateTodoUrlPreview);

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

function makeTodo(overrides?: Partial<TodoWithUrls>): TodoWithUrls {
  return {
    id: "todo-1",
    userId: "user-1",
    parentId: null,
    listId: "list-today",
    listEnteredAt: "2026-01-01T00:00:00.000Z",
    title: "Buy milk",
    titleFromLink: false,
    notes: null,
    completed: false,
    completedAt: null,
    position: "a0",
    dueDate: null,
    recurrence: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    pinned: false,
    sticky: false,
    urls: [],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Test wrapper providing a fresh QueryClient per test
// ---------------------------------------------------------------------------

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  function Wrapper({ children }: { children: ReactNode }) {
    return createElement(
      QueryClientProvider,
      { client: queryClient },
      children,
    );
  }

  return { queryClient, Wrapper };
}

// ---------------------------------------------------------------------------
// useTodos
// ---------------------------------------------------------------------------

describe("useTodos", () => {
  it("fetches todos and returns them", async () => {
    const todos = [makeTodo(), makeTodo({ id: "todo-2", title: "Call mom" })];
    mockGetTodos.mockResolvedValue(todos);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useTodos(), {
      wrapper: Wrapper,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toHaveLength(2);
    expect(result.current.data?.[0].title).toBe("Buy milk");
  });

  it("exposes loading state while fetching", () => {
    mockGetTodos.mockImplementation(() => new Promise(() => {})); // never resolves

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useTodos(), { wrapper: Wrapper });

    expect(result.current.isPending).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// useCreateTodo
// ---------------------------------------------------------------------------

describe("useCreateTodo", () => {
  beforeEach(() => {
    mockGetTodos.mockResolvedValue([]);
  });

  it("calls createTodo server function with the provided input", async () => {
    const newTodo = makeTodo({ id: "todo-new", title: "New task" });
    mockCreateTodo.mockResolvedValue(newTodo as never);

    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useCreateTodo(), { wrapper: Wrapper });

    result.current.mutate({ title: "New task" });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mockCreateTodo).toHaveBeenCalledWith({
      data: { title: "New task" },
    });
  });
});

// ---------------------------------------------------------------------------
// useUpdateTodo – optimistic updates
// ---------------------------------------------------------------------------

describe("useUpdateTodo", () => {
  const TODO_QUERY_KEY = ["todos"];

  function seedQueryClient(
    queryClient: QueryClient,
    todos: TodoWithUrls[],
  ): void {
    queryClient.setQueryData(TODO_QUERY_KEY, todos);
  }

  it("optimistically updates the matching todo before the server responds", async () => {
    // Server response resolves after we inspect the optimistic state
    let resolveUpdate!: (value: TodoWithUrls) => void;
    const serverPromise = new Promise<TodoWithUrls>((res) => {
      resolveUpdate = res;
    });
    mockUpdateTodo.mockReturnValue(serverPromise as never);

    const initialTodo = makeTodo();
    const { queryClient, Wrapper } = createWrapper();
    seedQueryClient(queryClient, [initialTodo]);

    const { result } = renderHook(() => useUpdateTodo(), { wrapper: Wrapper });

    result.current.mutate({
      id: "todo-1",
      input: { title: "Updated title" },
    });

    // Optimistic cache update should be visible immediately
    await waitFor(() => {
      const cached = queryClient.getQueryData<TodoWithUrls[]>(TODO_QUERY_KEY);
      expect(cached?.[0]?.title).toBe("Updated title");
    });

    // Let the mutation settle
    resolveUpdate(makeTodo({ title: "Updated title" }));
  });

  it("rolls back to the snapshot when the mutation errors", async () => {
    mockUpdateTodo.mockRejectedValue(new Error("Server error"));

    const initialTodo = makeTodo({ title: "Original title" });
    const { queryClient, Wrapper } = createWrapper();
    seedQueryClient(queryClient, [initialTodo]);

    const { result } = renderHook(() => useUpdateTodo(), { wrapper: Wrapper });

    result.current.mutate({
      id: "todo-1",
      input: { title: "Should be rolled back" },
    });

    await waitFor(() => expect(result.current.isError).toBe(true));

    const cached = queryClient.getQueryData<TodoWithUrls[]>(TODO_QUERY_KEY);
    expect(cached?.[0]?.title).toBe("Original title");
  });

  it("does not mutate todos that don't match the id", async () => {
    mockUpdateTodo.mockResolvedValue(makeTodo() as never);

    const todos = [
      makeTodo({ id: "todo-1", title: "First" }),
      makeTodo({ id: "todo-2", title: "Second" }),
    ];
    const { queryClient, Wrapper } = createWrapper();
    seedQueryClient(queryClient, todos);

    const { result } = renderHook(() => useUpdateTodo(), { wrapper: Wrapper });

    result.current.mutate({ id: "todo-1", input: { title: "First Updated" } });

    await waitFor(() => {
      const cached = queryClient.getQueryData<TodoWithUrls[]>(TODO_QUERY_KEY);
      expect(cached?.[0]?.title).toBe("First Updated");
      expect(cached?.[1]?.title).toBe("Second"); // untouched
    });
  });

  it("applies completed flag optimistically", async () => {
    let resolveUpdate!: (v: TodoWithUrls) => void;
    mockUpdateTodo.mockReturnValue(
      new Promise<TodoWithUrls>((res) => {
        resolveUpdate = res;
      }) as never,
    );

    const initialTodo = makeTodo({ completed: false });
    const { queryClient, Wrapper } = createWrapper();
    seedQueryClient(queryClient, [initialTodo]);

    const { result } = renderHook(() => useUpdateTodo(), { wrapper: Wrapper });

    result.current.mutate({ id: "todo-1", input: { completed: true } });

    await waitFor(() => {
      const cached = queryClient.getQueryData<TodoWithUrls[]>(TODO_QUERY_KEY);
      expect(cached?.[0]?.completed).toBe(true);
    });

    resolveUpdate(makeTodo({ completed: true }));
  });

  describe("two saves in flight (#892)", () => {
    function held() {
      let resolve!: (value: TodoWithUrls) => void;
      const promise = new Promise<TodoWithUrls>((res) => {
        resolve = res;
      });
      return { promise, resolve };
    }

    async function setup(todos: TodoWithUrls[]) {
      vi.clearAllMocks();
      mockGetTodos.mockResolvedValue(todos);
      const { queryClient, Wrapper } = createWrapper();
      seedQueryClient(queryClient, todos);
      const { result } = renderHook(
        () => ({ todos: useTodos(), update: useUpdateTodo() }),
        { wrapper: Wrapper },
      );
      // The mount's own refetch.
      await waitFor(() => expect(result.current.todos.isFetching).toBe(false));
      mockGetTodos.mockClear();
      const title = (id = "todo-1") =>
        queryClient
          .getQueryData<TodoWithUrls[]>(TODO_QUERY_KEY)
          ?.find((todo) => todo.id === id)?.title;
      return { queryClient, result, title };
    }

    it("sends a todo's second save once its first settles, showing both straight away", async () => {
      const first = held();
      const second = held();
      mockUpdateTodo
        .mockReturnValueOnce(first.promise as never)
        .mockReturnValueOnce(second.promise as never);
      const { result, title } = await setup([makeTodo()]);

      act(() => {
        result.current.update.mutate({
          id: "todo-1",
          input: { title: "Hello" },
        });
      });
      await waitFor(() => expect(title()).toBe("Hello"));
      await waitFor(() => expect(mockUpdateTodo).toHaveBeenCalledTimes(1));

      act(() => {
        result.current.update.mutate({
          id: "todo-1",
          input: { title: "Hello world" },
        });
      });
      await waitFor(() => expect(title()).toBe("Hello world"));
      // Give the second save every chance to go out early.
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(mockUpdateTodo).toHaveBeenCalledTimes(1);

      await act(async () => {
        first.resolve(makeTodo({ title: "Hello" }));
      });
      await waitFor(() => expect(mockUpdateTodo).toHaveBeenCalledTimes(2));
      expect(mockUpdateTodo.mock.calls[1][0]).toEqual({
        data: { id: "todo-1", input: { title: "Hello world" } },
      });
      await act(async () => {
        second.resolve(makeTodo({ title: "Hello world" }));
      });
    });

    it("sends the next save even when the one before it fails", async () => {
      const second = held();
      mockUpdateTodo
        .mockRejectedValueOnce(new Error("Server error"))
        .mockReturnValueOnce(second.promise as never);
      const { result } = await setup([makeTodo()]);

      act(() => {
        result.current.update.mutate({ id: "todo-1", input: { title: "A" } });
        result.current.update.mutate({ id: "todo-1", input: { title: "B" } });
      });
      await waitFor(() => expect(mockUpdateTodo).toHaveBeenCalledTimes(2));
      await act(async () => {
        second.resolve(makeTodo({ title: "B" }));
      });
    });

    it("doesn't hold another todo's save behind it", async () => {
      const first = held();
      const other = held();
      mockUpdateTodo
        .mockReturnValueOnce(first.promise as never)
        .mockReturnValueOnce(other.promise as never);
      const { result } = await setup([
        makeTodo(),
        makeTodo({ id: "todo-2", title: "Call mom" }),
      ]);

      act(() => {
        result.current.update.mutate({ id: "todo-1", input: { title: "A" } });
        result.current.update.mutate({ id: "todo-2", input: { title: "B" } });
      });
      await waitFor(() => expect(mockUpdateTodo).toHaveBeenCalledTimes(2));
      expect(mockUpdateTodo.mock.calls[1][0]).toEqual({
        data: { id: "todo-2", input: { title: "B" } },
      });
      await act(async () => {
        first.resolve(makeTodo({ title: "A" }));
        other.resolve(makeTodo({ id: "todo-2", title: "B" }));
      });
    });

    it("refetches todos once, after the last save settles", async () => {
      const first = held();
      const second = held();
      mockUpdateTodo
        .mockReturnValueOnce(first.promise as never)
        .mockReturnValueOnce(second.promise as never);
      const { result, title } = await setup([makeTodo()]);

      act(() => {
        result.current.update.mutate({
          id: "todo-1",
          input: { title: "Hello" },
        });
        result.current.update.mutate({
          id: "todo-1",
          input: { title: "Hello world" },
        });
      });
      await waitFor(() => expect(mockUpdateTodo).toHaveBeenCalledTimes(1));

      // The server still has "Hello": a refetch now would put it back.
      mockGetTodos.mockResolvedValue([makeTodo({ title: "Hello" })]);
      await act(async () => {
        first.resolve(makeTodo({ title: "Hello" }));
      });
      await waitFor(() => expect(mockUpdateTodo).toHaveBeenCalledTimes(2));
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(mockGetTodos).not.toHaveBeenCalled();
      expect(title()).toBe("Hello world");

      mockGetTodos.mockResolvedValue([makeTodo({ title: "Hello world" })]);
      await act(async () => {
        second.resolve(makeTodo({ title: "Hello world" }));
      });
      await waitFor(() => expect(mockGetTodos).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(result.current.todos.isFetching).toBe(false));
      expect(mockGetTodos).toHaveBeenCalledTimes(1);
      expect(title()).toBe("Hello world");
    });
  });
});

// ---------------------------------------------------------------------------
// useDeleteTodo – optimistic removal
// ---------------------------------------------------------------------------

describe("useDeleteTodo", () => {
  const TODO_QUERY_KEY = ["todos"];

  function seedQueryClient(
    queryClient: QueryClient,
    todos: TodoWithUrls[],
  ): void {
    queryClient.setQueryData(TODO_QUERY_KEY, todos);
  }

  it("optimistically removes the todo before the server responds", async () => {
    let resolveDelete!: (v: unknown) => void;
    mockDeleteTodo.mockReturnValue(
      new Promise((res) => {
        resolveDelete = res;
      }) as never,
    );

    const todos = [
      makeTodo({ id: "todo-1", title: "First" }),
      makeTodo({ id: "todo-2", title: "Second" }),
    ];
    const { queryClient, Wrapper } = createWrapper();
    seedQueryClient(queryClient, todos);

    const { result } = renderHook(() => useDeleteTodo(), { wrapper: Wrapper });

    result.current.mutate("todo-1");

    // todo-1 should be removed from cache optimistically
    await waitFor(() => {
      const cached = queryClient.getQueryData<TodoWithUrls[]>(TODO_QUERY_KEY);
      expect(cached).toHaveLength(1);
      expect(cached?.[0]?.id).toBe("todo-2");
    });

    resolveDelete({ success: true });
  });

  it("rolls back the removed todo when the mutation errors", async () => {
    mockDeleteTodo.mockRejectedValue(new Error("Server error"));

    const todos = [
      makeTodo({ id: "todo-1", title: "First" }),
      makeTodo({ id: "todo-2", title: "Second" }),
    ];
    const { queryClient, Wrapper } = createWrapper();
    seedQueryClient(queryClient, todos);

    const { result } = renderHook(() => useDeleteTodo(), { wrapper: Wrapper });

    result.current.mutate("todo-1");

    await waitFor(() => expect(result.current.isError).toBe(true));

    const cached = queryClient.getQueryData<TodoWithUrls[]>(TODO_QUERY_KEY);
    expect(cached).toHaveLength(2);
    expect(cached?.[0]?.id).toBe("todo-1");
  });
});

// ---------------------------------------------------------------------------
// useSmartCreate
// ---------------------------------------------------------------------------

describe("useSmartCreate", () => {
  /** Add `text` with the request left in flight, and return the stand-in row. */
  async function optimisticRow(text: string): Promise<TodoWithUrls> {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );
    const { queryClient, Wrapper } = createWrapper();
    queryClient.setQueryData(["todos"], []);
    const { result } = renderHook(() => useSmartCreate(), {
      wrapper: Wrapper,
    });
    result.current.mutate({ text });
    let row: TodoWithUrls | undefined;
    await waitFor(() => {
      row = queryClient.getQueryData<TodoWithUrls[]>(["todos"])?.[0];
      expect(row).toBeDefined();
    });
    vi.unstubAllGlobals();
    return row as TodoWithUrls;
  }

  const now = new Date("2026-11-03T12:00:00Z");

  it("shows a bare link as being fetched while the request is in flight", async () => {
    const row = await optimisticRow("https://www.yoox.com/us/men");
    expect(displayTitle(row)).toBe("Check yoox.com");
    expect(rowMeta(row, [], now, "UTC")).toEqual([
      {
        kind: "link",
        text: "yoox.com",
        href: "https://www.yoox.com/us/men",
        more: 0,
        fetching: true,
      },
    ]);
  });

  it("keeps the words and shows the link as fetching when there's text too", async () => {
    const row = await optimisticRow("Read https://example.com/a later");
    expect(displayTitle(row)).toBe("Read later");
    expect(rowMeta(row, [], now, "UTC")).toMatchObject([
      { kind: "link", text: "example.com", fetching: true },
    ]);
  });

  it("keeps a second line in notes, as the API does", async () => {
    const row = await optimisticRow("Read this\nhttps://example.com/a");
    expect(row.title).toBe("Read this");
    expect(row.notes).toBe("https://example.com/a");
    expect(row.urls.map((u) => u.fetchStatus)).toEqual(["pending"]);
  });

  it("adds a plain todo with no links", async () => {
    const row = await optimisticRow("Buy milk");
    expect(row.title).toBe("Buy milk");
    expect(row.urls).toEqual([]);
  });

  it("swaps the stand-in for the saved todo once it saves", async () => {
    const saved = makeTodo({ id: "todo-saved", title: "Buy milk" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ todos: [saved] })),
    );
    const { queryClient, Wrapper } = createWrapper();
    const existing = makeTodo({ id: "todo-old", position: "a5" });
    queryClient.setQueryData(["todos"], [existing]);
    const { result } = renderHook(() => useSmartCreate(), {
      wrapper: Wrapper,
    });
    await act(() => result.current.mutateAsync({ text: "Buy milk" }));
    vi.unstubAllGlobals();
    expect(
      queryClient.getQueryData<TodoWithUrls[]>(["todos"])?.map((t) => t.id),
    ).toEqual(["todo-saved", "todo-old"]);
  });

  /** Add `text`, with the API answering `body`, and return the cached todos. */
  async function savedRows(text: string, body: unknown) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(body)),
    );
    const { queryClient, Wrapper } = createWrapper();
    queryClient.setQueryData(["todos"], []);
    const { result } = renderHook(() => useSmartCreate(), {
      wrapper: Wrapper,
    });
    await act(() => result.current.mutateAsync({ text }));
    vi.unstubAllGlobals();
    return queryClient.getQueryData<TodoWithUrls[]>(["todos"]) ?? [];
  }

  it("caches a saved todo with no urls as having no links", async () => {
    const { urls: _, ...bare } = makeTodo({ id: "todo-saved" });
    const [row] = await savedRows("Buy milk", { todos: [bare] });
    expect(row.id).toBe("todo-saved");
    expect(row.urls).toEqual([]);
    expect(() => rowMeta(row, [], now, "UTC")).not.toThrow();
  });

  it("keeps a saved todo's pending link through the swap", async () => {
    const saved = makeTodo({
      id: "todo-saved",
      title: "Read",
      urls: [
        {
          id: "url-1",
          todoId: "todo-saved",
          url: "https://example.com/",
          title: null,
          description: null,
          siteName: null,
          favicon: null,
          image: null,
          showPreview: true,
          position: "a0",
          fetchStatus: "pending",
          fetchedAt: null,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    });
    const [row] = await savedRows("Read https://example.com", {
      todos: [saved],
    });
    expect(row.id).toBe("todo-saved");
    expect(rowMeta(row, [], now, "UTC")).toMatchObject([
      { kind: "link", text: "example.com", fetching: true },
    ]);
  });
});

// ---------------------------------------------------------------------------
// useProcessTodo
// ---------------------------------------------------------------------------

describe("useProcessTodo", () => {
  it("says nothing when there are no links, and still refetches", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ status: "ok", links: 0 }, { status: 200 }),
      ),
    );
    const info = vi.spyOn(toast, "info");
    const error = vi.spyOn(toast, "error");
    const success = vi.spyOn(toast, "success");
    const { queryClient, Wrapper } = createWrapper();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useProcessTodo(), {
      wrapper: Wrapper,
    });
    await act(() => result.current.mutateAsync("todo-1"));
    expect(info).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(success).not.toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["todos"] });
    info.mockRestore();
    error.mockRestore();
    success.mockRestore();
    vi.unstubAllGlobals();
  });
});

// ---------------------------------------------------------------------------
// Failure toasts: the apps' sentence, except messages that say what to do
// ---------------------------------------------------------------------------

describe("failure toasts", () => {
  const SERVER_ERROR = new Error("Request failed (500)");

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetTodos.mockReturnValue(new Promise(() => {}));
  });

  async function failWith(run: () => Promise<unknown>) {
    const error = vi.spyOn(toast, "error");
    await act(async () => {
      await run().catch(() => {});
    });
    const shown = error.mock.calls.map(([message]) => message);
    error.mockRestore();
    return shown;
  }

  function apiFails(body: unknown, status: number) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(body, { status })),
    );
  }

  it("adding a todo", async () => {
    mockCreateTodo.mockRejectedValue(SERVER_ERROR);
    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useCreateTodo(), { wrapper: Wrapper });
    expect(
      await failWith(() => result.current.mutateAsync({ title: "Buy milk" })),
    ).toEqual(["Couldn’t add the todo"]);
  });

  it("editing a todo", async () => {
    mockUpdateTodo.mockRejectedValue(SERVER_ERROR);
    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useUpdateTodo(), { wrapper: Wrapper });
    expect(
      await failWith(() =>
        result.current.mutateAsync({
          id: "todo-1",
          input: { title: "Buy oat milk" },
        }),
      ),
    ).toEqual(["Couldn’t save that change"]);
  });

  it("deleting a todo", async () => {
    mockDeleteTodo.mockRejectedValue(SERVER_ERROR);
    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useDeleteTodo(), { wrapper: Wrapper });
    expect(await failWith(() => result.current.mutateAsync("todo-1"))).toEqual([
      "Couldn’t delete the todo",
    ]);
  });

  it("changing a link", async () => {
    mockUpdateTodoUrlPreview.mockRejectedValue(SERVER_ERROR);
    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useUpdateUrlPreview(), {
      wrapper: Wrapper,
    });
    expect(
      await failWith(() =>
        result.current.mutateAsync({ id: "url-1", showPreview: false }),
      ),
    ).toEqual(["Couldn’t change the link"]);
  });

  it("removing a link", async () => {
    mockDeleteTodoUrl.mockRejectedValue(SERVER_ERROR);
    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useDeleteTodoUrl(), {
      wrapper: Wrapper,
    });
    expect(await failWith(() => result.current.mutateAsync("url-1"))).toEqual([
      "Couldn’t remove the link",
    ]);
  });

  it("adding a link, when the API fails", async () => {
    apiFails({ error: "Request failed (500)", code: "internal" }, 500);
    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useAddTodoUrl(), { wrapper: Wrapper });
    expect(
      await failWith(() =>
        result.current.mutateAsync({ todoId: "todo-1", url: "example.com" }),
      ),
    ).toEqual(["Couldn’t add the link"]);
    vi.unstubAllGlobals();
  });

  it("adding a link that isn't one shows invalid_url's own message", async () => {
    apiFails(
      { error: "That doesn't look like a link.", code: "invalid_url" },
      400,
    );
    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useAddTodoUrl(), { wrapper: Wrapper });
    expect(
      await failWith(() =>
        result.current.mutateAsync({ todoId: "todo-1", url: "nope" }),
      ),
    ).toEqual(["That doesn't look like a link."]);
    vi.unstubAllGlobals();
  });

  it("retrying a link, when the browser can't reach the API", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useProcessTodo(), {
      wrapper: Wrapper,
    });
    expect(await failWith(() => result.current.mutateAsync("todo-1"))).toEqual([
      "Couldn’t retry the link",
    ]);
    vi.unstubAllGlobals();
  });

  it("retrying a link too often shows rate_limited's own message", async () => {
    apiFails(
      {
        error: "Too many requests. Try again in a minute.",
        code: "rate_limited",
      },
      429,
    );
    const { Wrapper } = createWrapper();
    const { result } = renderHook(() => useProcessTodo(), {
      wrapper: Wrapper,
    });
    expect(await failWith(() => result.current.mutateAsync("todo-1"))).toEqual([
      "Too many requests. Try again in a minute.",
    ]);
    vi.unstubAllGlobals();
  });
});

// ---------------------------------------------------------------------------
// #893: a todo that's still saving
// ---------------------------------------------------------------------------

// A todo you've just added shows at once under a temp- id. A change aimed at
// it before its create returns waits for the real id, and never sends the
// temp- one (which the API answers with TodoNotFoundError).
describe("a todo that's still saving", () => {
  const REAL_ID = "5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d";
  const SUB_ID = "6b7c8d9e-0f1a-4b2c-8d3e-4f5a6b7c8d9e";

  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (err: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  let smart: ReturnType<typeof deferred<Response>>;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetTodos.mockReturnValue(new Promise(() => {}));
    smart = deferred<Response>();
    fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/todos/smart")) return smart.promise;
      if (url.endsWith("/urls")) {
        return Response.json({ id: "url-1", url: "https://example.com" });
      }
      return Response.json({ status: "queued", links: 1 });
    });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  function setup(todos: TodoWithUrls[] = []) {
    const { queryClient, Wrapper } = createWrapper();
    queryClient.setQueryData(["todos"], todos);
    const { result } = renderHook(
      () => ({
        smartCreate: useSmartCreate(),
        createTodo: useCreateTodo(),
        updateTodo: useUpdateTodo(),
        deleteTodo: useDeleteTodo(),
        addUrl: useAddTodoUrl(),
        process: useProcessTodo(),
      }),
      { wrapper: Wrapper },
    );
    const cached = () =>
      queryClient.getQueryData<TodoWithUrls[]>(["todos"]) ?? [];
    return { queryClient, result, cached };
  }

  /** Start a create that stays open, and return the stand-in's temp id. */
  async function startCreate(
    cached: () => TodoWithUrls[],
    run: () => Promise<unknown>,
    match: (todo: TodoWithUrls) => boolean = () => true,
  ): Promise<string> {
    let done: Promise<unknown> = Promise.resolve();
    act(() => {
      done = run();
    });
    done.catch(() => {});
    let tempId = "";
    await waitFor(() => {
      tempId = cached().find(match)?.id ?? "";
      expect(tempId).toMatch(/^temp-/);
    });
    return tempId;
  }

  /** Let the smart create return the saved todo. */
  async function saveSmart(saved = makeTodo({ id: REAL_ID })) {
    await act(async () => {
      smart.resolve(Response.json({ todos: [saved] }));
    });
  }

  function apiCalls(): string[] {
    return fetchMock.mock.calls
      .map(([url]) => String(url))
      .filter((url) => !url.endsWith("/todos/smart"));
  }

  it("checking it waits for the create, then sends the real id", async () => {
    mockUpdateTodo.mockResolvedValue(makeTodo({ id: REAL_ID }) as never);
    const { result, cached } = setup();
    const tempId = await startCreate(cached, () =>
      result.current.smartCreate.mutateAsync({ text: "Buy milk" }),
    );

    let checked: Promise<unknown> = Promise.resolve();
    act(() => {
      checked = result.current.updateTodo.mutateAsync({
        id: tempId,
        input: { completed: true },
      });
    });
    await waitFor(() => expect(cached()[0]?.completed).toBe(true));
    expect(mockUpdateTodo).not.toHaveBeenCalled();

    await saveSmart();
    await act(() => checked);
    expect(mockUpdateTodo).toHaveBeenCalledWith({
      data: { id: REAL_ID, input: { completed: true } },
    });
    // The swap to the saved row kept the check rather than unticking it.
    expect(cached()).toMatchObject([{ id: REAL_ID, completed: true }]);
  });

  it("an edit waits for the create, then sends the real id", async () => {
    mockUpdateTodo.mockResolvedValue(makeTodo({ id: REAL_ID }) as never);
    const { result, cached } = setup();
    const tempId = await startCreate(cached, () =>
      result.current.smartCreate.mutateAsync({ text: "Buy milk" }),
    );
    let edited: Promise<unknown> = Promise.resolve();
    act(() => {
      edited = result.current.updateTodo.mutateAsync({
        id: tempId,
        input: { title: "Buy oat milk" },
      });
    });
    await waitFor(() => expect(cached()[0]?.title).toBe("Buy oat milk"));
    expect(mockUpdateTodo).not.toHaveBeenCalled();

    await saveSmart(makeTodo({ id: REAL_ID, title: "Buy milk" }));
    await act(() => edited);
    expect(mockUpdateTodo).toHaveBeenCalledWith({
      data: { id: REAL_ID, input: { title: "Buy oat milk" } },
    });
    expect(cached()).toMatchObject([{ id: REAL_ID, title: "Buy oat milk" }]);
  });

  it("a subtask added under it waits for the parent's real id", async () => {
    mockCreateTodo.mockResolvedValue(
      makeTodo({ id: SUB_ID, parentId: REAL_ID, title: "Oat" }) as never,
    );
    const { result, cached } = setup();
    const tempId = await startCreate(cached, () =>
      result.current.smartCreate.mutateAsync({ text: "Buy milk" }),
    );
    let added: Promise<unknown> = Promise.resolve();
    act(() => {
      added = result.current.createTodo.mutateAsync({
        title: "Oat",
        parentId: tempId,
      });
    });
    await waitFor(() =>
      expect(cached().find((t) => t.title === "Oat")?.parentId).toBe(tempId),
    );
    expect(mockCreateTodo).not.toHaveBeenCalled();

    await saveSmart();
    await act(() => added);
    expect(mockCreateTodo).toHaveBeenCalledWith({
      data: { title: "Oat", parentId: REAL_ID },
    });
    // useCreateTodo swaps its saved row in, rather than leaving the temp
    // row until the refetch.
    expect(cached().map((t) => [t.id, t.parentId])).toEqual(
      expect.arrayContaining([
        [REAL_ID, null],
        [SUB_ID, REAL_ID],
      ]),
    );
  });

  it("a subtask's row follows its parent to the real id while it saves", async () => {
    // The subtask's own create stays open after the parent saves.
    mockCreateTodo.mockReturnValue(new Promise(() => {}));
    const { result, cached } = setup();
    const tempId = await startCreate(cached, () =>
      result.current.smartCreate.mutateAsync({ text: "Buy milk" }),
    );
    act(() => {
      result.current.createTodo
        .mutateAsync({ title: "Oat", parentId: tempId })
        .catch(() => {});
    });
    await saveSmart();
    await waitFor(() => expect(mockCreateTodo).toHaveBeenCalled());
    expect(cached().find((t) => t.title === "Oat")?.parentId).toBe(REAL_ID);
  });

  it("toggling a subtask that's still saving waits for its real id", async () => {
    const parent = makeTodo({ id: REAL_ID });
    const subtask = deferred<TodoWithUrls>();
    mockCreateTodo.mockReturnValue(subtask.promise as never);
    mockUpdateTodo.mockResolvedValue(makeTodo({ id: SUB_ID }) as never);
    const { result, cached } = setup([parent]);
    const tempId = await startCreate(
      cached,
      () =>
        result.current.createTodo.mutateAsync({
          title: "Oat",
          parentId: REAL_ID,
        }),
      (t) => t.parentId === REAL_ID,
    );
    let toggled: Promise<unknown> = Promise.resolve();
    act(() => {
      toggled = result.current.updateTodo.mutateAsync({
        id: tempId,
        input: { completed: true },
      });
    });
    await waitFor(() =>
      expect(cached().find((t) => t.id === tempId)?.completed).toBe(true),
    );
    expect(mockUpdateTodo).not.toHaveBeenCalled();

    await act(async () => {
      subtask.resolve(
        makeTodo({ id: SUB_ID, parentId: REAL_ID, title: "Oat" }),
      );
      await toggled;
    });
    expect(mockUpdateTodo).toHaveBeenCalledWith({
      data: { id: SUB_ID, input: { completed: true } },
    });
    expect(cached().find((t) => t.id === SUB_ID)?.completed).toBe(true);
  });

  it("adding a link waits for the create, then posts to the real id", async () => {
    const { result, cached } = setup();
    const tempId = await startCreate(cached, () =>
      result.current.smartCreate.mutateAsync({ text: "Buy milk" }),
    );
    let linked: Promise<unknown> = Promise.resolve();
    act(() => {
      linked = result.current.addUrl.mutateAsync({
        todoId: tempId,
        url: "https://example.com",
      });
    });
    await waitFor(() => expect(cached()[0]?.urls).toHaveLength(1));
    expect(apiCalls()).toEqual([]);

    await saveSmart();
    await act(() => linked);
    expect(apiCalls()).toEqual([
      expect.stringMatching(`/todos/${REAL_ID}/urls$`),
    ]);
    // The pending card stays on the saved row.
    expect(cached()[0]).toMatchObject({
      id: REAL_ID,
      urls: [{ todoId: REAL_ID }],
    });
  });

  it("deleting and processing it wait for the real id too", async () => {
    mockDeleteTodo.mockResolvedValue(undefined as never);
    const { result, cached } = setup();
    const tempId = await startCreate(cached, () =>
      result.current.smartCreate.mutateAsync({ text: "Buy milk" }),
    );
    let sent: Promise<unknown> = Promise.resolve();
    act(() => {
      sent = Promise.all([
        result.current.process.mutateAsync(tempId),
        result.current.deleteTodo.mutateAsync(tempId),
      ]);
    });
    await waitFor(() => expect(cached()).toEqual([]));
    expect(apiCalls()).toEqual([]);
    expect(mockDeleteTodo).not.toHaveBeenCalled();

    await saveSmart();
    await act(() => sent);
    expect(apiCalls()).toEqual([
      expect.stringMatching(`/todos/${REAL_ID}/process$`),
    ]);
    expect(mockDeleteTodo).toHaveBeenCalledWith({ data: REAL_ID });
  });

  it("if the create fails, nothing aimed at it is sent and only the create toasts", async () => {
    const create = deferred<TodoWithUrls>();
    mockCreateTodo.mockReturnValueOnce(create.promise as never);
    const error = vi.spyOn(toast, "error");
    const { result, cached } = setup();
    const tempId = await startCreate(cached, () =>
      result.current.createTodo.mutateAsync({ title: "Buy milk" }),
    );

    const aimed: Promise<unknown>[] = [];
    act(() => {
      aimed.push(
        result.current.updateTodo.mutateAsync({
          id: tempId,
          input: { completed: true },
        }),
        result.current.createTodo.mutateAsync({
          title: "Oat",
          parentId: tempId,
        }),
        result.current.addUrl.mutateAsync({
          todoId: tempId,
          url: "https://example.com",
        }),
        result.current.process.mutateAsync(tempId),
        result.current.deleteTodo.mutateAsync(tempId),
      );
    });
    const settled = Promise.allSettled(aimed);
    await act(async () => {
      create.reject(new Error("Request failed (500)"));
      await settled;
    });

    expect(mockCreateTodo).toHaveBeenCalledTimes(1);
    expect(mockUpdateTodo).not.toHaveBeenCalled();
    expect(mockDeleteTodo).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(error.mock.calls.map(([m]) => m)).toEqual(["Couldn’t add the todo"]);
    // Every rollback leaves the failed todo (and its subtask) gone.
    await waitFor(() => expect(cached()).toEqual([]));
    error.mockRestore();
  });
});
