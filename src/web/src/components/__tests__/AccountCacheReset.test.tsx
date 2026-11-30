import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@clerk/tanstack-react-start", () => ({ useAuth: vi.fn() }));

import { useAuth } from "@clerk/tanstack-react-start";
import { AccountCacheReset } from "../AccountCacheReset";

function setUser(userId: string | null | undefined) {
  vi.mocked(useAuth).mockReturnValue({ userId } as ReturnType<typeof useAuth>);
}

/** Renders with a cache holding one account's todos, and a rerender. */
function renderWithTodos(userId: string | null | undefined) {
  const queryClient = new QueryClient();
  queryClient.setQueryData(["todos"], [{ id: "todo-a" }]);
  setUser(userId);
  // A new element each time, so React renders again rather than reusing it.
  const ui = () => (
    <QueryClientProvider client={queryClient}>
      <AccountCacheReset />
    </QueryClientProvider>
  );
  const { rerender } = render(ui());
  return {
    todos: () => queryClient.getQueryData(["todos"]),
    switchTo: (next: string | null | undefined) => {
      setUser(next);
      rerender(ui());
    },
  };
}

describe("AccountCacheReset", () => {
  it("keeps the cache the page loaded with", () => {
    const page = renderWithTodos(undefined);
    page.switchTo("user_a");
    expect(page.todos()).toEqual([{ id: "todo-a" }]);
  });

  it("empties the cache on sign-out", () => {
    const page = renderWithTodos("user_a");
    page.switchTo(null);
    expect(page.todos()).toBeUndefined();
  });

  it("empties the cache when another account signs in", () => {
    const page = renderWithTodos("user_a");
    page.switchTo("user_b");
    expect(page.todos()).toBeUndefined();
  });
});
