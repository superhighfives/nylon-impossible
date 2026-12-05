import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@clerk/tanstack-react-start", () => ({
  useAuth: () => ({ getToken: async () => "session-jwt", isSignedIn: true }),
  useClerk: () => ({ signOut: vi.fn() }),
}));
vi.mock("../../DevEnvironmentIndicator", () => ({
  useDevEnvironment: () => null,
}));
vi.mock("@/lib/toast", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/toast")>()),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), dismiss: vi.fn() },
}));

import { toast } from "@/lib/toast";
import { SettingsScreen } from "../SettingsScreen";

const TOKEN = `nyl_${"a".repeat(43)}`;
const NEW_TOKEN = `nyl_${"b".repeat(43)}`;
const USER = {
  id: "user_1",
  email: "sam@example.com",
  theme: "system",
  timezone: "UTC",
  timezoneAuto: true,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
};

type Info = { createdAt: string; lastUsedAt: string | null } | null;
let stored: Info;
let gmailAccounts: string[];
let gmailFails: boolean;
let failNext: string | null;
let fetchMock: ReturnType<typeof vi.fn>;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/** The API token requests the screen made, as "METHOD path". */
const tokenRequests = () =>
  fetchMock.mock.calls
    .filter(([url]) => String(url).endsWith("/users/me/api-token"))
    .map(([, init]) => (init as RequestInit | undefined)?.method ?? "GET");

beforeEach(() => {
  stored = null;
  failNext = null;
  gmailAccounts = [];
  gmailFails = false;
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    const method = init?.method ?? "GET";
    expect(new Headers(init?.headers).get("Authorization")).toBe(
      "Bearer session-jwt",
    );
    if (path === "/users/me" && method === "DELETE") {
      return json({ error: "Request failed (500)", code: "internal" }, 500);
    }
    if (path === "/users/me/gmail" && method === "DELETE") {
      if (gmailFails) return json({ error: "x", code: "internal" }, 500);
      gmailAccounts = [];
      return new Response(null, { status: 204 });
    }
    if (path === "/users/me") return json({ ...USER, gmailAccounts });
    if (path !== "/users/me/api-token") throw new Error(`unexpected ${path}`);
    if (failNext === method) return json({ error: "x", code: "x" }, 500);
    if (method === "GET") return json({ token: stored });
    if (method === "POST") {
      const token = stored ? NEW_TOKEN : TOKEN;
      stored = { createdAt: "2026-11-10T12:00:00.000Z", lastUsedAt: null };
      return json({ token, createdAt: stored.createdAt }, 201);
    }
    stored = null;
    return new Response(null, { status: 204 });
  });
  vi.stubGlobal("fetch", fetchMock);
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
    configurable: true,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderSettings(open = true) {
  const onClose = vi.fn();
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  const view = render(<SettingsScreen open={open} onClose={onClose} />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
  return {
    ...view,
    rerenderOpen: (next: boolean) =>
      view.rerender(<SettingsScreen open={next} onClose={onClose} />),
  };
}

/** Create token, once the token query has answered and enabled it. */
async function createButton() {
  const button = await screen.findByRole("button", { name: "Create token" });
  await waitFor(() => expect(button).toBeEnabled());
  return button;
}

describe("SettingsScreen: API token", () => {
  it("with no token, offers Create token and says what it's for", async () => {
    renderSettings();
    await createButton();
    expect(
      screen.getByText(
        "Lets your own scripts read your lists and todos. It can’t change anything.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "API docs" })).toBeNull();
  });

  it("Create token posts, then shows the token once with Copy, a curl line and the docs link", async () => {
    renderSettings();
    fireEvent.click(await createButton());

    const field = await screen.findByRole("textbox", { name: "API token" });
    expect(field).toHaveValue(TOKEN);
    expect(field).toHaveAttribute("readonly");
    expect(tokenRequests()).toEqual(["GET", "POST"]);
    expect(
      screen.getByText("Copy it now. You won’t see it again."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        `curl -H "Authorization: Bearer ${TOKEN}" http://localhost:8787/v1/lists/today/todos`,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "API docs" })).toHaveAttribute(
      "href",
      "/docs/api",
    );

    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(TOKEN);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Copied"));
  });

  it("closing Settings hides the token; reopening shows its dates instead", async () => {
    const { rerenderOpen } = renderSettings();
    fireEvent.click(await createButton());
    await screen.findByRole("textbox", { name: "API token" });

    rerenderOpen(false);
    rerenderOpen(true);
    expect(
      await screen.findByText("Created 10 Nov 2026 · Never used"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "API token" })).toBeNull();
    expect(screen.queryByText(new RegExp(TOKEN))).toBeNull();
  });

  it("with a token, shows when it was made and last used, with Regenerate, Revoke and the docs link", async () => {
    stored = {
      createdAt: "2026-11-03T12:00:00.000Z",
      lastUsedAt: "2026-11-05T12:00:00.000Z",
    };
    renderSettings();
    expect(
      await screen.findByText("Created 3 Nov 2026 · Last used 5 Nov"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Regenerate" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Revoke" })).toHaveClass(
      "text-n-overdue",
    );
    expect(screen.getByRole("link", { name: "API docs" })).toHaveAttribute(
      "href",
      "/docs/api",
    );
    expect(screen.queryByRole("button", { name: "Create token" })).toBeNull();
  });

  it("says Never used for a token that hasn't been", async () => {
    stored = { createdAt: "2026-11-03T12:00:00.000Z", lastUsedAt: null };
    renderSettings();
    expect(
      await screen.findByText("Created 3 Nov 2026 · Never used"),
    ).toBeInTheDocument();
  });

  describe("Regenerate", () => {
    beforeEach(() => {
      stored = { createdAt: "2026-11-03T12:00:00.000Z", lastUsedAt: null };
    });

    it("asks first; cancelling sends nothing", async () => {
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
      renderSettings();
      fireEvent.click(
        await screen.findByRole("button", { name: "Regenerate" }),
      );
      expect(confirm).toHaveBeenCalledWith(
        "Regenerate your API token? Anything using the current one will stop working.",
      );
      expect(tokenRequests()).toEqual(["GET"]);
      expect(screen.getByRole("button", { name: "Regenerate" })).toBeEnabled();
    });

    it("confirming posts and shows the new token", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      renderSettings();
      fireEvent.click(
        await screen.findByRole("button", { name: "Regenerate" }),
      );
      expect(
        await screen.findByRole("textbox", { name: "API token" }),
      ).toHaveValue(NEW_TOKEN);
      expect(tokenRequests()).toEqual(["GET", "POST"]);
    });

    it("a failure shows the error toast", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      failNext = "POST";
      renderSettings();
      fireEvent.click(
        await screen.findByRole("button", { name: "Regenerate" }),
      );
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          "Couldn’t regenerate the token",
        ),
      );
    });
  });

  describe("Revoke", () => {
    beforeEach(() => {
      stored = { createdAt: "2026-11-03T12:00:00.000Z", lastUsedAt: null };
    });

    it("asks first; cancelling sends nothing", async () => {
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
      renderSettings();
      fireEvent.click(await screen.findByRole("button", { name: "Revoke" }));
      expect(confirm).toHaveBeenCalledWith(
        "Revoke your API token? Anything using it will stop working.",
      );
      expect(tokenRequests()).toEqual(["GET"]);
    });

    it("confirming deletes it, toasts, and goes back to Create token", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      renderSettings();
      fireEvent.click(await screen.findByRole("button", { name: "Revoke" }));
      expect(
        await screen.findByRole("button", { name: "Create token" }),
      ).toBeInTheDocument();
      expect(tokenRequests()).toEqual(["GET", "DELETE"]);
      expect(toast.success).toHaveBeenCalledWith("Token revoked");
    });

    it("a failure shows the error toast and keeps the token", async () => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      failNext = "DELETE";
      renderSettings();
      fireEvent.click(await screen.findByRole("button", { name: "Revoke" }));
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith("Couldn’t revoke the token"),
      );
      expect(
        screen.getByRole("button", { name: "Revoke" }),
      ).toBeInTheDocument();
    });
  });

  it("a failed create shows the error toast", async () => {
    failNext = "POST";
    renderSettings();
    fireEvent.click(await createButton());
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Couldn’t create the token"),
    );
    await act(async () => {});
    expect(screen.queryByRole("textbox", { name: "API token" })).toBeNull();
  });

  it("doesn't ask for the token while Settings is closed", async () => {
    renderSettings(false);
    await act(async () => {});
    expect(tokenRequests()).toEqual([]);
  });
});

describe("SettingsScreen: About", () => {
  it("lists Privacy policy, Terms of service, then Report a problem, each in a new tab", async () => {
    renderSettings();
    const about = (await screen.findByRole("heading", { name: "About" }))
      .parentElement as HTMLElement;
    const links = within(about).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([
      "Privacy policy",
      "Terms of service",
      "Report a problem",
    ]);
    const report = within(about).getByRole("link", {
      name: "Report a problem",
    });
    expect(report).toHaveAttribute(
      "href",
      "https://github.com/superhighfives/nylon-impossible/issues/new/choose",
    );
    expect(report).toHaveAttribute("target", "_blank");
    expect(report).toHaveAttribute("rel", "noopener");
  });
});

describe("SettingsScreen: account deletion", () => {
  const CONFIRM =
    "Delete your account? This permanently deletes your account, todos and lists. This can’t be undone.";

  it("says what deleting removes, in the apps' words", async () => {
    renderSettings();
    expect(
      await screen.findByRole("button", { name: "Delete my account" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Permanently deletes your account, todos and lists. This can’t be undone.",
      ),
    ).toBeInTheDocument();
  });

  it("asks first, and cancelling sends nothing", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderSettings();
    const button = await screen.findByRole("button", {
      name: "Delete my account",
    });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    expect(confirm).toHaveBeenCalledWith(CONFIRM);
    expect(
      fetchMock.mock.calls.some(
        ([, init]) => (init as RequestInit | undefined)?.method === "DELETE",
      ),
    ).toBe(false);
  });

  it("a failure toasts the apps' sentence, not the server's message", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderSettings();
    const button = await screen.findByRole("button", {
      name: "Delete my account",
    });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Couldn’t delete your account. Try again.",
      ),
    );
  });
});

describe("SettingsScreen: Gmail", () => {
  const CONFIRM =
    "Disconnect Gmail? The Nylon panel in Gmail will ask you to connect again.";
  const gmailRequests = () =>
    fetchMock.mock.calls.filter(([url]) =>
      String(url).endsWith("/users/me/gmail"),
    );

  it("has no Gmail section when no Google account is connected", async () => {
    renderSettings();
    await screen.findByRole("heading", { name: "About" });
    await act(async () => {});
    expect(screen.queryByRole("heading", { name: "Gmail" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Disconnect Gmail" }),
    ).toBeNull();
  });

  it("shows the connected addresses, the button in ink and the hint, after API token and before About", async () => {
    gmailAccounts = ["sam@gmail.com", "sam.work@gmail.com"];
    renderSettings();
    const heading = await screen.findByRole("heading", { name: "Gmail" });
    const gmail = heading.parentElement as HTMLElement;
    expect(
      within(gmail).getByText("Connected as sam@gmail.com, sam.work@gmail.com"),
    ).toBeInTheDocument();
    const button = within(gmail).getByRole("button", {
      name: "Disconnect Gmail",
    });
    expect(button).toHaveClass("text-n-ink");
    expect(button).not.toHaveClass("text-n-overdue");
    expect(
      within(gmail).getByText(
        "The Nylon panel in Gmail will ask you to connect again. To remove the panel, uninstall the add-on in Gmail.",
      ),
    ).toBeInTheDocument();

    const headings = screen.getAllByRole("heading").map((h) => h.textContent);
    expect(headings.indexOf("Gmail")).toBe(headings.indexOf("API token") + 1);
    expect(headings.indexOf("About")).toBe(headings.indexOf("Gmail") + 1);
  });

  it("asks first; cancelling sends nothing", async () => {
    gmailAccounts = ["sam@gmail.com"];
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderSettings();
    fireEvent.click(
      await screen.findByRole("button", { name: "Disconnect Gmail" }),
    );
    expect(confirm).toHaveBeenCalledWith(CONFIRM);
    expect(gmailRequests()).toEqual([]);
    expect(screen.getByRole("heading", { name: "Gmail" })).toBeInTheDocument();
  });

  it("confirming disconnects, toasts without Undo and hides the section", async () => {
    gmailAccounts = ["sam@gmail.com"];
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderSettings();
    fireEvent.click(
      await screen.findByRole("button", { name: "Disconnect Gmail" }),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Gmail disconnected"),
    );
    expect(vi.mocked(toast.success).mock.calls.at(-1)).toHaveLength(1);
    expect(gmailRequests()).toHaveLength(1);
    expect((gmailRequests()[0][1] as RequestInit | undefined)?.method).toBe(
      "DELETE",
    );
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Gmail" })).toBeNull(),
    );
  });

  it("a failure toasts the apps' sentence and keeps the section", async () => {
    gmailAccounts = ["sam@gmail.com"];
    gmailFails = true;
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderSettings();
    fireEvent.click(
      await screen.findByRole("button", { name: "Disconnect Gmail" }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Couldn’t disconnect Gmail"),
    );
    expect(toast.success).not.toHaveBeenCalledWith("Gmail disconnected");
    expect(screen.getByRole("heading", { name: "Gmail" })).toBeInTheDocument();
  });
});
