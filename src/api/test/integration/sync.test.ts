import { env, SELF } from "cloudflare:test";
import { verifyToken } from "@clerk/backend";
import { SYNC_CHANGES_MAX, TODO_NOTES_MAX } from "@nylon-impossible/shared";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { writeTodoDelete, writeTodoUpdate } from "../../src/handlers/sync";
import { getDb, lists, todos, todoUrls, userTitle } from "../../src/lib/db";
import { applyLinkTitle, finishTodoLinks } from "../../src/lib/process-todo";
import {
  mockFetchUrlMetadata,
  resetUrlMetadataMock,
} from "../__mocks__/url-metadata";
import {
  cleanDb,
  getTombstone,
  seedTodo,
  seedTodoUrl,
  seedUser,
} from "../helpers";

// @clerk/backend is aliased to our mock in vitest.config.ts
const mockVerifyToken = verifyToken as ReturnType<
  typeof import("vitest")["vi"]["fn"]
>;

const AUTH_HEADER = { Authorization: "Bearer test-token" };

/**
 * A row the sync stamped itself carries the time the request started, and the
 * response's `syncedAt` is the database's second at the pull, at the end. So
 * the stamp is in `syncedAt`'s second or a little before it, never after.
 */
function expectStampedDuringSync(stamp: Date | string, syncedAt: string) {
  const stampSeconds = Math.floor(new Date(stamp).getTime() / 1000);
  const cutoffSeconds = new Date(syncedAt).getTime() / 1000;
  expect(stampSeconds).toBeLessThanOrEqual(cutoffSeconds);
  expect(stampSeconds).toBeGreaterThan(cutoffSeconds - 5);
}

async function syncRequest(body: object) {
  return SELF.fetch("http://localhost/todos/sync", {
    method: "POST",
    headers: { ...AUTH_HEADER, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}


// A server-side write that isn't sync or link processing: completes the todo
// in place, as the web's server functions do.
async function completeOutsideSync(id: string) {
  await getDb(env.DB)
    .update(todos)
    .set({ completed: true, updatedAt: new Date() })
    .where(eq(todos.id, id));
}

describe("Sync endpoint", () => {
  beforeEach(async () => {
    await cleanDb();
    mockVerifyToken.mockReset();
    mockVerifyToken.mockResolvedValue({ sub: "user_test_123" });
    await seedUser();
  });

  it("returns all todos on first sync (no lastSyncedAt)", async () => {
    await seedTodo(crypto.randomUUID(), "user_test_123", {
      title: "Existing todo",
    });

    const res = await syncRequest({ changes: [] });
    expect(res.status).toBe(200);

    const body = await res.json<any>();
    expect(body.todos).toHaveLength(1);
    expect(body.todos[0].title).toBe("Existing todo");
    expect(body.syncedAt).toBeTruthy();
    expect(body.conflicts).toEqual([]);
  });

  it("returns all todos when the user has more than D1's 100-bound-param cap", async () => {
    // Regression for the production outage: the related-row fetch binds one
    // `inArray` param per todoId, so >100 todos overflowed a single D1
    // statement and the whole sync threw. Without chunking this test fails with
    // a D1 "too many SQL variables" error rather than an assertion.
    const TODO_COUNT = 101;
    for (let i = 0; i < TODO_COUNT; i++) {
      await seedTodo(crypto.randomUUID(), "user_test_123", {
        title: `Todo ${i}`,
      });
    }
    // Exercise the URLs join too (the query that threw in production logs).
    const withUrl = await seedTodo(crypto.randomUUID(), "user_test_123", {
      title: "Has url",
    });
    await seedTodoUrl(withUrl.id, "https://example.com");

    const res = await syncRequest({ changes: [] });
    expect(res.status).toBe(200);

    const body = await res.json<any>();
    expect(body.todos).toHaveLength(TODO_COUNT + 1);
    const withUrls = body.todos.find((t: any) => t.id === withUrl.id);
    expect(withUrls?.urls).toHaveLength(1);
  });

  it("creates a new todo via sync", async () => {
    const now = new Date().toISOString();
    const res = await syncRequest({
      changes: [
        {
          id: "550e8400-e29b-41d4-a716-446655440000",
          title: "Synced todo",
          completed: false,
          position: "a0",
          updatedAt: now,
        },
      ],
    });
    expect(res.status).toBe(200);

    const body = await res.json<any>();
    expect(body.todos).toHaveLength(1);
    expect(body.todos[0].title).toBe("Synced todo");
    expect(body.todos[0].id).toBe("550e8400-e29b-41d4-a716-446655440000");
  });

  it("updates existing todo when local change is newer", async () => {
    const past = new Date("2025-01-01T00:00:00Z").toISOString();
    const future = new Date("2099-01-01T00:00:00Z").toISOString();

    // Create via sync with past timestamp
    await syncRequest({
      changes: [
        {
          id: "550e8400-e29b-41d4-a716-446655440000",
          title: "Original",
          completed: false,
          position: "a0",
          updatedAt: past,
        },
      ],
    });

    // Update via sync with future timestamp
    const res = await syncRequest({
      lastSyncedAt: past,
      changes: [
        {
          id: "550e8400-e29b-41d4-a716-446655440000",
          title: "Updated",
          updatedAt: future,
        },
      ],
    });
    expect(res.status).toBe(200);

    const body = await res.json<any>();
    expect(body.todos[0].title).toBe("Updated");
    expect(body.conflicts).toEqual([]);
  });

  it("reports conflict when local change is older (server wins)", async () => {
    const future = new Date("2099-01-01T00:00:00Z").toISOString();
    const past = new Date("2025-01-01T00:00:00Z").toISOString();

    // Create with future timestamp
    await syncRequest({
      changes: [
        {
          id: "550e8400-e29b-41d4-a716-446655440000",
          title: "Server version",
          completed: false,
          position: "a0",
          updatedAt: future,
        },
      ],
    });

    // Try to update with older timestamp
    const res = await syncRequest({
      lastSyncedAt: past,
      changes: [
        {
          id: "550e8400-e29b-41d4-a716-446655440000",
          title: "Old client version",
          updatedAt: past,
        },
      ],
    });
    expect(res.status).toBe(200);

    const body = await res.json<any>();
    // Server version should be kept
    expect(body.todos[0].title).toBe("Server version");
    // Conflict should be reported
    expect(body.conflicts).toHaveLength(1);
    expect(body.conflicts[0].resolution).toBe("remote");
  });

  it("deletes a todo via sync when newer", async () => {
    const past = new Date("2025-01-01T00:00:00Z").toISOString();
    const future = new Date("2099-01-01T00:00:00Z").toISOString();

    // Create
    await syncRequest({
      changes: [
        {
          id: "550e8400-e29b-41d4-a716-446655440000",
          title: "To delete",
          completed: false,
          position: "a0",
          updatedAt: past,
        },
      ],
    });

    // Delete via sync with newer timestamp
    const res = await syncRequest({
      lastSyncedAt: past,
      changes: [
        {
          id: "550e8400-e29b-41d4-a716-446655440000",
          deleted: true,
          updatedAt: future,
        },
      ],
    });
    expect(res.status).toBe(200);

    const body = await res.json<any>();
    expect(body.todos).toHaveLength(0);
  });

  it("normalizes uppercase UUIDs to lowercase", async () => {
    const now = new Date().toISOString();
    const uppercaseId = "550E8400-E29B-41D4-A716-446655440000";

    const res = await syncRequest({
      changes: [
        {
          id: uppercaseId,
          title: "iOS todo",
          completed: false,
          position: "a0",
          updatedAt: now,
        },
      ],
    });
    expect(res.status).toBe(200);

    const body = await res.json<any>();
    expect(body.todos[0].id).toBe(uppercaseId.toLowerCase());
  });

  it("auto-creates user via Clerk lookup if not in DB", async () => {
    await cleanDb(); // Remove seeded user

    const now = new Date().toISOString();
    const res = await syncRequest({
      changes: [
        {
          id: "550e8400-e29b-41d4-a716-446655440000",
          title: "First sync",
          completed: false,
          position: "a0",
          updatedAt: now,
        },
      ],
    });
    expect(res.status).toBe(200);

    const body = await res.json<any>();
    expect(body.todos).toHaveLength(1);
  });

  it("returns 400 for invalid request body", async () => {
    const res = await syncRequest({ invalid: true });
    expect(res.status).toBe(400);
  });

  // --- Long URL title tests (iOS Share Extension bug fix) ---

  it("accepts and truncates a title longer than 500 chars instead of returning 400", async () => {
    // Reproduces the bug: iOS Share Extension sets title to "Check: <full URL>"
    // which can exceed 500 chars for long Google Search URLs.
    const longTitle =
      "Check: https://www.google.com/search?client=safari&q=gore+verbinski+movies" +
      "&hl=en-gb&sxsrf=ANbLn76rl8EWt3s-sRZlDv--tCpL-SRfQ:1773632961047" +
      "&si=AL3DRZHJoCibURVB0Hlwa-VLMfrQPpzwFnTejTFWQtOOMkUhYejHgfrv" +
      "x".repeat(600); // pad well past 500 chars

    const now = new Date().toISOString();
    const res = await syncRequest({
      changes: [
        {
          id: "550e8400-e29b-41d4-a716-446655440001",
          title: longTitle,
          completed: false,
          position: "a0",
          updatedAt: now,
        },
      ],
    });

    // Must not reject with 400 — the server should truncate gracefully
    expect(res.status).toBe(200);

    const body = await res.json<any>();
    expect(body.todos).toHaveLength(1);
    expect(body.todos[0].title.length).toBeLessThanOrEqual(500);
    expect(body.todos[0].title).toMatch(/\.\.\.$/); // truncation marker
  });

  it("stores a truncated title that still starts with the original prefix", async () => {
    const prefix = "Check: https://www.example.com/search?q=";
    const longTitle = prefix + "a".repeat(600);
    const now = new Date().toISOString();

    await syncRequest({
      changes: [
        {
          id: "550e8400-e29b-41d4-a716-446655440002",
          title: longTitle,
          completed: false,
          position: "a0",
          updatedAt: now,
        },
      ],
    });

    // Fetch back via a fresh sync to confirm what was persisted
    const res = await syncRequest({ changes: [] });
    const body = await res.json<any>();
    const todo = body.todos.find(
      (t: any) => t.id === "550e8400-e29b-41d4-a716-446655440002",
    );
    expect(todo).toBeTruthy();
    expect(todo.title.startsWith(prefix)).toBe(true);
    expect(todo.title.length).toBeLessThanOrEqual(500);
  });

  // --- URL extraction from notes (iOS share sheet) ---

  it("extracts URLs from notes and stores them in todoUrls", async () => {
    const now = new Date().toISOString();
    const todoId = "550e8400-e29b-41d4-a716-446655440010";

    const res = await syncRequest({
      changes: [
        {
          id: todoId,
          title: "Check quiche.industries",
          notes: "URL: https://quiche.industries/browser/",
          completed: false,
          position: "a0",
          updatedAt: now,
        },
      ],
    });
    expect(res.status).toBe(200);

    const db = getDb(env.DB);
    const urls = await db
      .select()
      .from(todoUrls)
      .where(eq(todoUrls.todoId, todoId));

    expect(urls).toHaveLength(1);
    expect(urls[0].url).toBe("https://quiche.industries/browser/");
  });

  it("clears the URL from notes after extraction", async () => {
    const now = new Date().toISOString();
    const todoId = "550e8400-e29b-41d4-a716-446655440011";

    await syncRequest({
      changes: [
        {
          id: todoId,
          title: "Check quiche.industries",
          notes: "URL: https://quiche.industries/browser/",
          completed: false,
          position: "a0",
          updatedAt: now,
        },
      ],
    });

    // The notes should be cleared since it only contained the URL
    const res = await syncRequest({ changes: [] });
    const body = await res.json<any>();
    const todo = body.todos.find((t: any) => t.id === todoId);
    expect(todo).toBeTruthy();
    expect(todo.notes).toBeNull();
  });

  // What the clean-up strips is pinned as-is, quirks included: it eats
  // punctuation inside the URL's run (a `,` or `)` straight after it) and
  // leaves a URL followed by `"` alone.
  it.each([
    ["a bare URL", "https://example.com/a", null],
    ["a URL: prefix", "URL: https://example.com/a", null],
    ["a URL then a full stop", "See https://example.com/a.", "See"],
    [
      "a URL then a full stop mid-note",
      "See https://example.com/a. Then more",
      "See  Then more",
    ],
    ["a URL then )", "(see https://example.com/a) later", "(see  later"],
    ["a URL then ,", "https://example.com/a, then more", "then more"],
    [
      "a URL mid-sentence",
      "Read https://example.com/a before lunch",
      "Read  before lunch",
    ],
    [
      'a URL then "',
      'Quote "https://example.com/a" here',
      'Quote "https://example.com/a" here',
    ],
    [
      "a URL: line after text",
      "Line one\nURL: https://example.com/a",
      "Line one",
    ],
  ])("cleans notes with %s", async (_, notes, cleaned) => {
    const todoId = crypto.randomUUID();
    await syncRequest({
      changes: [
        {
          id: todoId,
          title: "Read later",
          notes,
          updatedAt: new Date().toISOString(),
        },
      ],
    });

    const db = getDb(env.DB);
    const [row] = await db.select().from(todos).where(eq(todos.id, todoId));
    expect(row.notes).toBe(cleaned);
  });

  it("does not duplicate URLs already in todoUrls on re-sync", async () => {
    const now = new Date().toISOString();
    const later = new Date(Date.now() + 1000).toISOString();
    const todoId = "550e8400-e29b-41d4-a716-446655440012";

    // First sync — creates the todo and extracts the URL
    await syncRequest({
      changes: [
        {
          id: todoId,
          title: "Check quiche.industries",
          notes: "URL: https://quiche.industries/browser/",
          completed: false,
          position: "a0",
          updatedAt: now,
        },
      ],
    });

    // Second sync — update with same URL in notes again
    await syncRequest({
      changes: [
        {
          id: todoId,
          title: "Check quiche.industries",
          notes: "URL: https://quiche.industries/browser/",
          completed: false,
          position: "a0",
          updatedAt: later,
        },
      ],
    });

    const db = getDb(env.DB);
    const urls = await db
      .select()
      .from(todoUrls)
      .where(eq(todoUrls.todoId, todoId));

    expect(urls).toHaveLength(1);
  });

  it("stores URLs sent explicitly in the urls field without touching notes", async () => {
    const now = new Date().toISOString();
    const todoId = "550e8400-e29b-41d4-a716-446655440015";

    const res = await syncRequest({
      changes: [
        {
          id: todoId,
          title: "Check quiche.industries",
          notes: "A plain note with no URL",
          completed: false,
          position: "a0",
          updatedAt: now,
          urls: [{ url: "https://quiche.industries/explicit" }],
        },
      ],
    });
    expect(res.status).toBe(200);

    const db = getDb(env.DB);
    const urls = await db
      .select()
      .from(todoUrls)
      .where(eq(todoUrls.todoId, todoId));

    expect(urls).toHaveLength(1);
    expect(urls[0].url).toBe("https://quiche.industries/explicit");

    // Notes should be untouched — no regex cleaning on the explicit path
    const body = await syncRequest({ changes: [] }).then((r) => r.json<any>());
    const todo = body.todos.find((t: any) => t.id === todoId);
    expect(todo.notes).toBe("A plain note with no URL");
  });

  it("keeps notes at the notes limit, and rejects one character more", async () => {
    const now = new Date().toISOString();
    const todoId = "550e8400-e29b-41d4-a716-446655440016";
    const notes = "word ".repeat(TODO_NOTES_MAX / 5);
    expect(notes).toHaveLength(TODO_NOTES_MAX);
    const change = {
      id: todoId,
      title: "Long notes",
      completed: false,
      position: "a0",
      updatedAt: now,
    };

    const res = await syncRequest({ changes: [{ ...change, notes }] });
    expect(res.status).toBe(200);
    const body = await syncRequest({ changes: [] }).then((r) => r.json<any>());
    expect(body.todos.find((t: any) => t.id === todoId).notes).toBe(notes);

    const over = await syncRequest({
      changes: [{ ...change, notes: `${notes}a` }],
    });
    expect(over.status).toBe(400);
  });

  it("syncs SYNC_CHANGES_MAX changes, and rejects one more without writing any", async () => {
    expect(SYNC_CHANGES_MAX).toBe(500);
    const now = new Date().toISOString();
    const changesOf = (count: number, prefix: string) =>
      Array.from({ length: count }, (_, i) => ({
        id: crypto.randomUUID(),
        title: `${prefix} ${i}`,
        completed: false,
        position: `a${i}`,
        updatedAt: now,
      }));
    const db = getDb(env.DB);
    const count = async () =>
      (
        await db
          .select({ id: todos.id })
          .from(todos)
          .where(eq(todos.userId, "user_test_123"))
      ).length;

    const over = await syncRequest({
      changes: changesOf(SYNC_CHANGES_MAX + 1, "Over"),
    });
    expect(over.status).toBe(400);
    expect((await over.json<any>()).code).toBe("validation_failed");
    expect(await count()).toBe(0);

    const atCap = await syncRequest({
      changes: changesOf(SYNC_CHANGES_MAX, "At cap"),
    });
    expect(atCap.status).toBe(200);
    expect(await count()).toBe(SYNC_CHANGES_MAX);
  }, 60_000);

  it("keeps every link when one save adds more than fit in one insert", async () => {
    const now = new Date().toISOString();
    const todoId = "550e8400-e29b-41d4-a716-446655440017";
    const links = Array.from(
      { length: 50 },
      (_, i) => `https://quiche.industries/reading/${i}`,
    );

    const res = await syncRequest({
      changes: [
        {
          id: todoId,
          title: "Reading list",
          notes: links.join("\n"),
          completed: false,
          position: "a0",
          updatedAt: now,
        },
      ],
    });
    expect(res.status).toBe(200);

    const db = getDb(env.DB);
    const urls = await db
      .select()
      .from(todoUrls)
      .where(eq(todoUrls.todoId, todoId));
    expect(urls.map((u) => u.url).sort()).toEqual([...links].sort());
  });

  it("extracts URLs from both title and notes when both contain URLs", async () => {
    const now = new Date().toISOString();
    const todoId = "550e8400-e29b-41d4-a716-446655440013";

    const res = await syncRequest({
      changes: [
        {
          id: todoId,
          title: "Check https://quiche.industries/title-url",
          notes: "URL: https://quiche.industries/description-url",
          completed: false,
          position: "a0",
          updatedAt: now,
        },
      ],
    });
    expect(res.status).toBe(200);

    const db = getDb(env.DB);
    const urls = await db
      .select()
      .from(todoUrls)
      .where(eq(todoUrls.todoId, todoId));

    const extractedUrls = urls.map((u) => u.url).sort();
    expect(extractedUrls).toHaveLength(2);
    expect(extractedUrls).toContain("https://quiche.industries/title-url");
    expect(extractedUrls).toContain(
      "https://quiche.industries/description-url",
    ); // url extracted from notes
  });

  it("extracts URLs from title when only the title contains a URL", async () => {
    const now = new Date().toISOString();
    const todoId = "550e8400-e29b-41d4-a716-446655440014";

    const res = await syncRequest({
      changes: [
        {
          id: todoId,
          title: "Check https://quiche.industries/title-only",
          completed: false,
          position: "a0",
          updatedAt: now,
        },
      ],
    });
    expect(res.status).toBe(200);

    const db = getDb(env.DB);
    const urls = await db
      .select()
      .from(todoUrls)
      .where(eq(todoUrls.todoId, todoId));

    expect(urls).toHaveLength(1);
    expect(urls[0].url).toBe("https://quiche.industries/title-only");
  });

  it("updates an existing todo with a long title and truncates it", async () => {
    const past = new Date("2025-01-01T00:00:00Z").toISOString();
    const future = new Date("2099-01-01T00:00:00Z").toISOString();

    // Create with a normal title first
    await syncRequest({
      changes: [
        {
          id: "550e8400-e29b-41d4-a716-446655440003",
          title: "Original short title",
          completed: false,
          position: "a0",
          updatedAt: past,
        },
      ],
    });

    // Update with a title that exceeds 500 chars
    const longTitle = "Updated: " + "x".repeat(600);
    const res = await syncRequest({
      lastSyncedAt: past,
      changes: [
        {
          id: "550e8400-e29b-41d4-a716-446655440003",
          title: longTitle,
          updatedAt: future,
        },
      ],
    });

    expect(res.status).toBe(200);
    const body = await res.json<any>();
    expect(body.todos[0].title.length).toBeLessThanOrEqual(500);
    expect(body.todos[0].title.startsWith("Updated: ")).toBe(true);
  });

  it("still rejects a title that is an empty string", async () => {
    const now = new Date().toISOString();
    const res = await syncRequest({
      changes: [
        {
          id: "550e8400-e29b-41d4-a716-446655440004",
          title: "",
          completed: false,
          position: "a0",
          updatedAt: now,
        },
      ],
    });
    // min(1) validation should still catch empty titles
    expect(res.status).toBe(400);
  });

  describe("listId ownership", () => {
    it("rejects creating a todo in another user's list", async () => {
      mockVerifyToken.mockResolvedValue({ sub: "user_other" } as any);
      await seedUser("user_other", "other@example.com");
      const [otherUsersList] = await getDb(env.DB)
        .select()
        .from(lists)
        .where(eq(lists.userId, "user_other"));
      mockVerifyToken.mockResolvedValue({ sub: "user_test_123" });

      const todoId = "550e8400-e29b-41d4-a716-446655440010";
      const res = await syncRequest({
        changes: [
          {
            id: todoId,
            title: "Sneaky todo",
            listId: otherUsersList.id,
            updatedAt: new Date().toISOString(),
          },
        ],
      });
      expect(res.status).toBe(404);
      expect((await res.json<{ code: string }>()).code).toBe("list_not_found");

      const db = getDb(env.DB);
      const [stored] = await db
        .select()
        .from(todos)
        .where(eq(todos.id, todoId));
      expect(stored).toBeUndefined();
    });

    it("rejects moving an existing todo into another user's list", async () => {
      const todoId = "550e8400-e29b-41d4-a716-446655440011";
      const created = await seedTodo(todoId, "user_test_123", {
        title: "My todo",
      });

      mockVerifyToken.mockResolvedValue({ sub: "user_other" } as any);
      await seedUser("user_other", "other@example.com");
      const [otherUsersList] = await getDb(env.DB)
        .select()
        .from(lists)
        .where(eq(lists.userId, "user_other"));
      mockVerifyToken.mockResolvedValue({ sub: "user_test_123" });

      const res = await syncRequest({
        changes: [
          {
            id: todoId,
            listId: otherUsersList.id,
            updatedAt: new Date().toISOString(),
          },
        ],
      });
      expect(res.status).toBe(404);
      expect((await res.json<{ code: string }>()).code).toBe("list_not_found");

      const db = getDb(env.DB);
      const [stored] = await db
        .select()
        .from(todos)
        .where(eq(todos.id, todoId));
      expect(stored.listId).toBe(created?.listId);
    });
  });
});

describe("Sync — the delta pull's cutoff (#931)", () => {
  const USER = "user_test_123";
  const ROW = "93100000-0000-4000-8000-000000000001";
  const OTHER = "93100000-0000-4000-8000-000000000002";
  const LINK = "https://example.com/article";
  const hoursAgo = (h: number) =>
    new Date((Math.floor(Date.now() / 1000) - h * 3600) * 1000);

  beforeEach(async () => {
    await cleanDb();
    resetUrlMetadataMock();
    mockVerifyToken.mockReset();
    mockVerifyToken.mockResolvedValue({ sub: USER });
    await seedUser();
  });

  /** A device's sync with no changes: its pull, and the cursor it keeps. */
  async function pull(lastSyncedAt?: string) {
    const res = await syncRequest({ lastSyncedAt, changes: [] });
    expect(res.status).toBe(200);
    const body = await res.json<any>();
    return {
      ids: body.todos.map((t: any) => t.id) as string[],
      syncedAt: body.syncedAt as string,
    };
  }

  async function storedChangedAt(id: string) {
    const row = await env.DB.prepare(
      "SELECT changed_at AS changedAt, updated_at AS updatedAt FROM todos WHERE id = ?",
    )
      .bind(id)
      .first<{ changedAt: number | null; updatedAt: number }>();
    return row;
  }

  /** Hold a row's stamps at one second, as if both were written in it. */
  async function stampAt(id: string, seconds: number) {
    await env.DB.prepare(
      "UPDATE todos SET changed_at = ?, updated_at = ? WHERE id = ?",
    )
      .bind(seconds, seconds, id)
      .run();
  }

  /** An old row whose stamps are both well before any cursor. */
  async function seedOldTodo(id: string) {
    await seedTodo(id, USER, { updatedAt: hoursAgo(2) });
    await stampAt(id, hoursAgo(2).getTime() / 1000);
  }

  it("hands back the database's second at the read as syncedAt", async () => {
    const before = Math.floor(Date.now() / 1000) * 1000;
    const { syncedAt } = await pull();
    const after = Date.now();

    expect(syncedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.000Z$/);
    const at = new Date(syncedAt).getTime();
    expect(at).toBeGreaterThanOrEqual(before);
    expect(at).toBeLessThanOrEqual(after);
  });

  it("returns a row written after the read in the cutoff's own second", async () => {
    await seedOldTodo(ROW);
    const first = await pull();
    expect(first.ids).toEqual([ROW]);

    // Written after the pull, in the same second as the cursor it handed out.
    const cutoff = new Date(first.syncedAt).getTime() / 1000;
    await env.DB.prepare("UPDATE todos SET title = ? WHERE id = ?")
      .bind("Edited in the same second", ROW)
      .run();
    await stampAt(ROW, cutoff);

    const next = await pull(first.syncedAt);
    expect(next.ids).toEqual([ROW]);
  });

  it("returns another device's change stamped before the cursor", async () => {
    await seedOldTodo(ROW);
    const deviceA = await pull();

    // Device B was offline: it made both changes an hour ago, before A's
    // cursor, and syncs them now.
    const editedAt = hoursAgo(1).toISOString();
    const res = await syncRequest({
      changes: [
        { id: ROW, title: "Edited offline", updatedAt: editedAt },
        { id: OTHER, title: "Added offline", updatedAt: editedAt },
      ],
    });
    expect((await res.json<any>()).conflicts).toEqual([]);

    const next = await pull(deviceA.syncedAt);
    expect(next.ids.sort()).toEqual([ROW, OTHER].sort());
  });

  it("leaves out a row nothing has written since the cursor", async () => {
    await seedOldTodo(ROW);
    const first = await pull();
    const next = await pull(first.syncedAt);
    const cutoff = new Date(first.syncedAt).getTime() / 1000;
    expect((await storedChangedAt(ROW))?.changedAt).toBeLessThan(cutoff);
    expect(next.ids).toEqual([]);
  });

  describe("a write from outside /todos/sync", () => {
    /**
     * After the cursor, a write the trigger has to stamp: the row starts
     * with an old `changed_at`, and no handler sets the column.
     */
    async function expectInNextPull(write: () => Promise<void>) {
      const first = await pull();
      expect(first.ids).toContain(ROW);
      const cutoff = new Date(first.syncedAt).getTime() / 1000;

      await write();

      const stored = await storedChangedAt(ROW);
      expect(stored?.changedAt).toBeGreaterThanOrEqual(cutoff);
      const next = await pull(first.syncedAt);
      expect(next.ids).toEqual([ROW]);
    }

    it("is stamped by the trigger: a link's Show as URL (PATCH /todos/:id/urls/:urlId)", async () => {
      await seedOldTodo(ROW);
      const url = await seedTodoUrl(ROW, LINK);

      await expectInNextPull(async () => {
        const res = await SELF.fetch(
          `http://localhost/todos/${ROW}/urls/${url.id}`,
          {
            method: "PATCH",
            headers: { ...AUTH_HEADER, "Content-Type": "application/json" },
            body: JSON.stringify({ showPreview: false }),
          },
        );
        expect(res.status).toBe(200);
      });
    });

    it("is stamped by the trigger: link processing's bump (finishTodoLinks)", async () => {
      await seedOldTodo(ROW);
      const url = await seedTodoUrl(ROW, LINK);

      await expectInNextPull(async () => {
        mockFetchUrlMetadata({});
        await finishTodoLinks(getDb(env.DB), env, USER, [
          { id: url.id, todoId: ROW, url: LINK },
        ]);
      });
    });
  });

  describe("migration 0010", () => {
    const migration = () => {
      const found = env.TEST_MIGRATIONS.find((m) => m.name.startsWith("0010_"));
      if (!found) throw new Error("migration 0010 is missing");
      return found;
    };

    it("stamps a new row when it's inserted", async () => {
      await seedTodo(ROW, USER, { updatedAt: hoursAgo(2) });
      const stored = await storedChangedAt(ROW);
      expect(stored?.changedAt).toBeGreaterThan(Date.now() / 1000 - 60);
    });

    it("backfills changed_at from updated_at, before the triggers exist", async () => {
      const { queries } = migration();
      const backfill = queries.findIndex((q) =>
        q.includes("SET `changed_at` = `updated_at`"),
      );
      const firstTrigger = queries.findIndex((q) =>
        q.includes("CREATE TRIGGER"),
      );
      expect(backfill).toBeGreaterThan(-1);
      expect(backfill).toBeLessThan(firstTrigger);

      // A row from before the migration: no stamp yet. One `hoursAgo` call:
      // a second call can land in the next second.
      const updatedAt = hoursAgo(2);
      await seedTodo(ROW, USER, { updatedAt });
      await env.DB.prepare("UPDATE todos SET changed_at = NULL WHERE id = ?")
        .bind(ROW)
        .run();
      expect((await storedChangedAt(ROW))?.changedAt).toBeNull();

      await env.DB.prepare(queries[backfill]).run();

      const stored = await storedChangedAt(ROW);
      expect(stored?.changedAt).toBe(stored?.updatedAt);
      expect(stored?.changedAt).toBe(updatedAt.getTime() / 1000);
    });
  });
});

describe("Sync — changes for a deleted list or parent (#889)", () => {
  const LIST = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const IN_LIST = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const IN_TODAY = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  const NEW_TODO = "11111111-1111-4111-8111-111111111111";
  const PARENT = "22222222-2222-4222-8222-222222222222";
  const SUBTASK = "33333333-3333-4333-8333-333333333333";
  const past = new Date("2026-01-01T00:00:00Z");

  beforeEach(async () => {
    await cleanDb();
    mockVerifyToken.mockReset();
    mockVerifyToken.mockResolvedValue({ sub: "user_test_123" });
    await seedUser();
    await getDb(env.DB).insert(lists).values({
      id: LIST,
      userId: "user_test_123",
      name: "Groceries",
      kind: "custom",
      position: "b0",
    });
    await seedTodo(IN_LIST, "user_test_123", {
      title: "In the list",
      listId: LIST,
      updatedAt: past,
    });
    await seedTodo(IN_TODAY, "user_test_123", {
      title: "In Today",
      updatedAt: past,
    });
  });

  async function deleteList(id: string) {
    const res = await SELF.fetch(`http://localhost/lists/${id}`, {
      method: "DELETE",
      headers: AUTH_HEADER,
    });
    expect(res.status).toBe(200);
  }

  async function storedTodo(id: string) {
    const [row] = await getDb(env.DB)
      .select()
      .from(todos)
      .where(eq(todos.id, id));
    return row;
  }

  it("drops an update for a todo whose list was deleted, and saves the rest", async () => {
    await deleteList(LIST);
    const now = new Date().toISOString();

    const res = await syncRequest({
      changes: [
        { id: IN_LIST, title: "Edited offline", listId: LIST, updatedAt: now },
        { id: IN_TODAY, title: "Today, edited", updatedAt: now },
      ],
    });
    expect(res.status).toBe(200);

    const body = await res.json<any>();
    expect(body.todos.map((t: any) => t.id)).not.toContain(IN_LIST);
    expect(body.todos.find((t: any) => t.id === IN_TODAY)?.title).toBe(
      "Today, edited",
    );
    expect(body.conflicts).toEqual([
      expect.objectContaining({ id: IN_LIST, resolution: "remote" }),
    ]);
    expect(await storedTodo(IN_LIST)).toBeUndefined();
    expect((await storedTodo(IN_TODAY))?.title).toBe("Today, edited");
  });

  it("drops a new todo added to a list that was deleted", async () => {
    await deleteList(LIST);
    const now = new Date().toISOString();

    const res = await syncRequest({
      changes: [
        { id: NEW_TODO, title: "Added offline", listId: LIST, updatedAt: now },
        { id: IN_TODAY, title: "Today, edited", updatedAt: now },
      ],
    });
    expect(res.status).toBe(200);

    const body = await res.json<any>();
    expect(body.todos.map((t: any) => t.id)).not.toContain(NEW_TODO);
    expect(body.conflicts).toEqual([
      expect.objectContaining({ id: NEW_TODO, resolution: "remote" }),
    ]);
    expectStampedDuringSync(body.conflicts[0].remoteUpdatedAt, body.syncedAt);
    expect(await storedTodo(NEW_TODO)).toBeUndefined();
    expect((await storedTodo(IN_TODAY))?.title).toBe("Today, edited");
  });

  it("drops a subtask whose parent went with its list", async () => {
    await seedTodo(PARENT, "user_test_123", {
      title: "Parent",
      listId: LIST,
      updatedAt: past,
    });
    await deleteList(LIST);
    const now = new Date().toISOString();

    const res = await syncRequest({
      changes: [
        {
          id: SUBTASK,
          parentId: PARENT,
          title: "Subtask",
          listId: LIST,
          updatedAt: now,
        },
        { id: IN_TODAY, title: "Today, edited", updatedAt: now },
      ],
    });
    expect(res.status).toBe(200);

    const body = await res.json<any>();
    expect(body.todos.map((t: any) => t.id)).not.toContain(SUBTASK);
    expect(body.conflicts.map((c: any) => c.id)).toEqual([SUBTASK]);
    expect(await storedTodo(SUBTASK)).toBeUndefined();
    expect((await storedTodo(IN_TODAY))?.title).toBe("Today, edited");
  });

  it("drops a subtask whose parent was deleted", async () => {
    await seedTodo(PARENT, "user_test_123", {
      title: "Parent",
      updatedAt: past,
    });
    await getDb(env.DB).delete(todos).where(eq(todos.id, PARENT));
    const now = new Date().toISOString();

    const res = await syncRequest({
      changes: [
        { id: SUBTASK, parentId: PARENT, title: "Subtask", updatedAt: now },
        { id: IN_TODAY, title: "Today, edited", updatedAt: now },
      ],
    });
    expect(res.status).toBe(200);

    const body = await res.json<any>();
    expect(body.todos.map((t: any) => t.id)).not.toContain(SUBTASK);
    expect(body.conflicts.map((c: any) => c.id)).toEqual([SUBTASK]);
    expect(await storedTodo(SUBTASK)).toBeUndefined();
    expect((await storedTodo(IN_TODAY))?.title).toBe("Today, edited");
  });

  it("keeps a todo moved into a deleted list where it was, and saves the rest of the change", async () => {
    const todayListId = (await storedTodo(IN_TODAY))?.listId;
    await deleteList(LIST);
    const changedAt = new Date();

    const res = await syncRequest({
      changes: [
        {
          id: IN_TODAY,
          title: "Renamed and moved",
          notes: "Offline notes",
          listId: LIST,
          updatedAt: changedAt.toISOString(),
        },
      ],
    });
    expect(res.status).toBe(200);

    const body = await res.json<any>();
    const returned = body.todos.find((t: any) => t.id === IN_TODAY);
    expect(returned.listId).toBe(todayListId);
    expect(returned.title).toBe("Renamed and moved");
    expect(returned.notes).toBe("Offline notes");
    // Later than the change, even with updated_at stored in whole seconds,
    // so the sender takes this copy over its own.
    expect(new Date(returned.updatedAt).getTime()).toBeGreaterThan(
      changedAt.getTime(),
    );
    expect(body.conflicts).toEqual([
      expect.objectContaining({ id: IN_TODAY, resolution: "remote" }),
    ]);

    const stored = await storedTodo(IN_TODAY);
    expect(stored?.listId).toBe(todayListId);
    expect(stored?.title).toBe("Renamed and moved");
  });
});

describe("Sync — subtasks", () => {
  const PARENT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const CHILD_A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const CHILD_B = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const future = new Date("2099-01-01T00:00:00Z").toISOString();

  beforeEach(async () => {
    await cleanDb();
    mockVerifyToken.mockReset();
    mockVerifyToken.mockResolvedValue({ sub: "user_test_123" });
    await seedUser();
  });

  it("persists parentId on create and round-trips it in serialization", async () => {
    await seedTodo(PARENT, "user_test_123", { title: "Parent" });
    const res = await syncRequest({
      changes: [
        {
          id: CHILD_A,
          parentId: PARENT,
          title: "Child A",
          position: "a0",
          updatedAt: future,
        },
      ],
    });
    expect(res.status).toBe(200);
    const body = await res.json<any>();
    const child = body.todos.find((t: any) => t.id === CHILD_A);
    expect(child.parentId).toBe(PARENT);
  });

  it("creates a parent before its child when both are uploaded in one sync", async () => {
    const res = await syncRequest({
      changes: [
        {
          id: CHILD_A,
          parentId: PARENT,
          title: "Child A",
          updatedAt: future,
        },
        {
          id: PARENT,
          title: "Parent",
          updatedAt: future,
        },
      ],
    });
    expect(res.status).toBe(200);

    const db = getDb(env.DB);
    const rows = await db.select().from(todos);
    expect(rows.find((row) => row.id === PARENT)).toBeTruthy();
    expect(rows.find((row) => row.id === CHILD_A)?.parentId).toBe(PARENT);
  });

  it("drops a subtask whose parentId points at another user's todo, writing nothing", async () => {
    await seedUser("user_other", "other@example.com");
    await seedTodo(PARENT, "user_other", {
      title: "Other parent",
      recurrence: { frequency: "daily" },
      dueDate: new Date(future),
    });

    const res = await syncRequest({
      changes: [
        {
          id: CHILD_A,
          parentId: PARENT,
          title: "Child A",
          updatedAt: future,
        },
      ],
    });
    // Another account's todo looks missing to this user's query, so the
    // change is dropped like one whose parent was deleted (#889).
    expect(res.status).toBe(200);

    const body = await res.json<any>();
    expect(body.conflicts.map((c: any) => c.id)).toEqual([CHILD_A]);

    const db = getDb(env.DB);
    const [otherParent] = await db
      .select()
      .from(todos)
      .where(eq(todos.id, PARENT));
    expect(otherParent.recurrence).toEqual({ frequency: "daily" });
    expect(
      (await db.select().from(todos).where(eq(todos.id, CHILD_A))).length,
    ).toBe(0);
  });

  it("rejects parentId that points at another subtask", async () => {
    await seedTodo(PARENT, "user_test_123", { title: "Parent" });
    await seedTodo(CHILD_A, "user_test_123", {
      title: "Child A",
      parentId: PARENT,
    });

    const res = await syncRequest({
      changes: [
        {
          id: CHILD_B,
          parentId: CHILD_A,
          title: "Grandchild",
          updatedAt: future,
        },
      ],
    });
    expect(res.status).toBe(400);

    const body = await res.json<any>();
    expect(body.code).toBe("validation_failed");
    expect(
      body.details.some(
        (detail: { path: unknown[] }) =>
          detail.path.join(".") === "changes.0.parentId",
      ),
    ).toBe(true);
  });

  it("ignores parentId on update (immutable)", async () => {
    await seedTodo(PARENT, "user_test_123", { title: "Parent" });
    await seedTodo(CHILD_A, "user_test_123", {
      title: "Child A",
      parentId: PARENT,
    });
    // Try to reparent CHILD_A to null via an update — should be ignored.
    await syncRequest({
      changes: [
        { id: CHILD_A, parentId: null, title: "Renamed", updatedAt: future },
      ],
    });
    const db = getDb(env.DB);
    const [row] = await db.select().from(todos).where(eq(todos.id, CHILD_A));
    expect(row.parentId).toBe(PARENT);
    expect(row.title).toBe("Renamed");
  });

  it("cascades completion from parent to its subtasks", async () => {
    await seedTodo(PARENT, "user_test_123", { title: "Parent" });
    await seedTodo(CHILD_A, "user_test_123", { parentId: PARENT });
    await seedTodo(CHILD_B, "user_test_123", { parentId: PARENT });

    await syncRequest({
      changes: [{ id: PARENT, completed: true, updatedAt: future }],
    });

    const db = getDb(env.DB);
    const rows = await db.select().from(todos);
    for (const id of [PARENT, CHILD_A, CHILD_B]) {
      expect(rows.find((r) => r.id === id)?.completed).toBe(true);
    }
  });

  it("reopens subtasks when the parent is unchecked", async () => {
    await seedTodo(PARENT, "user_test_123", {
      title: "Parent",
      completed: true,
    });
    await seedTodo(CHILD_A, "user_test_123", {
      parentId: PARENT,
      completed: true,
    });

    await syncRequest({
      changes: [{ id: PARENT, completed: false, updatedAt: future }],
    });

    const db = getDb(env.DB);
    const [child] = await db.select().from(todos).where(eq(todos.id, CHILD_A));
    expect(child.completed).toBe(false);
  });

  it("drops a recurrence set on a todo that has subtasks", async () => {
    await seedTodo(PARENT, "user_test_123", { title: "Parent" });
    await seedTodo(CHILD_A, "user_test_123", { parentId: PARENT });

    await syncRequest({
      changes: [
        {
          id: PARENT,
          recurrence: { frequency: "daily" },
          dueDate: future,
          updatedAt: future,
        },
      ],
    });

    const db = getDb(env.DB);
    const [parent] = await db.select().from(todos).where(eq(todos.id, PARENT));
    expect(parent.recurrence).toBeNull();
  });

  it("forces recurrence null on a newly created subtask", async () => {
    await seedTodo(PARENT, "user_test_123", { title: "Parent" });

    await syncRequest({
      changes: [
        {
          id: CHILD_A,
          parentId: PARENT,
          title: "Child A",
          recurrence: { frequency: "weekly" },
          dueDate: future,
          updatedAt: future,
        },
      ],
    });

    const db = getDb(env.DB);
    const [child] = await db.select().from(todos).where(eq(todos.id, CHILD_A));
    expect(child.recurrence).toBeNull();
  });

  it("clears a recurring parent's recurrence when a subtask is added", async () => {
    await seedTodo(PARENT, "user_test_123", {
      title: "Parent",
      recurrence: { frequency: "daily" },
      dueDate: new Date(future),
    });

    await syncRequest({
      changes: [
        {
          id: CHILD_A,
          parentId: PARENT,
          title: "Child A",
          updatedAt: future,
        },
      ],
    });

    const db = getDb(env.DB);
    const [parent] = await db.select().from(todos).where(eq(todos.id, PARENT));
    expect(parent.recurrence).toBeNull();
  });
});

describe("Sync — completing a repeat", () => {
  const TODO = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const future = new Date("2099-01-01T00:00:00Z").toISOString();
  const DAY = 24 * 60 * 60 * 1000;

  // Today as a due day (UTC midnight); the test user has no time zone set, so
  // the server reads days in UTC too.
  const today = () => {
    const now = new Date();
    return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  };

  async function systemListId(systemKind: "today" | "thisWeek" | "someday") {
    const db = getDb(env.DB);
    const [list] = await db
      .select({ id: lists.id })
      .from(lists)
      .where(
        and(
          eq(lists.userId, "user_test_123"),
          eq(lists.systemKind, systemKind),
        ),
      );
    return list.id;
  }

  async function storedTodo() {
    const db = getDb(env.DB);
    const [row] = await db.select().from(todos).where(eq(todos.id, TODO));
    return row;
  }

  beforeEach(async () => {
    await cleanDb();
    mockVerifyToken.mockReset();
    mockVerifyToken.mockResolvedValue({ sub: "user_test_123" });
    await seedUser();
  });

  it("rolls the due date forward, stamps completedAt and places it by the new date", async () => {
    // A weekly repeat due today in Today: its next occurrence is 7 days out,
    // which placement puts in This week.
    await seedTodo(TODO, "user_test_123", {
      title: "Water plants",
      dueDate: new Date(today()),
      recurrence: { frequency: "weekly" },
    });
    const before = Date.now();

    const res = await syncRequest({
      changes: [{ id: TODO, completed: true, updatedAt: future }],
    });
    expect(res.status).toBe(200);

    const row = await storedTodo();
    expect(row.completed).toBe(false);
    expect(row.dueDate?.getTime()).toBe(today() + 7 * DAY);
    expect(row.completedAt?.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(row.recurrence).toEqual({ frequency: "weekly" });
    expect(row.listId).toBe(await systemListId("thisWeek"));
    expect(row.listEnteredAt?.toISOString()).toBe(future);
  });

  it("moves a repeat due tomorrow back into Today", async () => {
    await seedTodo(TODO, "user_test_123", {
      title: "Stretch",
      dueDate: new Date(today()),
      recurrence: { frequency: "daily" },
      listId: await systemListId("someday"),
    });

    await syncRequest({
      changes: [{ id: TODO, completed: true, updatedAt: future }],
    });

    const row = await storedTodo();
    expect(row.completed).toBe(false);
    expect(row.dueDate?.getTime()).toBe(today() + DAY);
    expect(row.listId).toBe(await systemListId("today"));
  });

  it("keeps the client's listId over placement when both arrive in one change", async () => {
    await seedTodo(TODO, "user_test_123", {
      title: "Water plants",
      dueDate: new Date(today()),
      recurrence: { frequency: "weekly" },
    });
    const someday = await systemListId("someday");

    await syncRequest({
      changes: [
        { id: TODO, completed: true, listId: someday, updatedAt: future },
      ],
    });

    const row = await storedTodo();
    expect(row.completed).toBe(false);
    expect(row.dueDate?.getTime()).toBe(today() + 7 * DAY);
    expect(row.listId).toBe(someday);
  });

  it("rolls forward from the client's dueDate when the change carries one", async () => {
    // Stored: due today, which would roll to tomorrow. The change moves it to
    // 3 days out as it completes, so it rolls from there instead.
    await seedTodo(TODO, "user_test_123", {
      title: "Stretch",
      dueDate: new Date(today()),
      recurrence: { frequency: "daily" },
    });

    await syncRequest({
      changes: [
        {
          id: TODO,
          completed: true,
          dueDate: new Date(today() + 3 * DAY).toISOString(),
          updatedAt: future,
        },
      ],
    });

    const row = await storedTodo();
    expect(row.completed).toBe(false);
    expect(row.dueDate?.getTime()).toBe(today() + 4 * DAY);
    expect(row.listId).toBe(await systemListId("thisWeek"));
  });

  it("completes a repeat that has subtasks like an ordinary todo", async () => {
    const CHILD = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    await seedTodo(TODO, "user_test_123", {
      title: "Parent",
      dueDate: new Date(today()),
      recurrence: { frequency: "daily" },
    });
    await seedTodo(CHILD, "user_test_123", { parentId: TODO });

    await syncRequest({
      changes: [{ id: TODO, completed: true, updatedAt: future }],
    });

    const row = await storedTodo();
    expect(row.completed).toBe(true);
    expect(row.recurrence).toBeNull();
    expect(row.dueDate?.getTime()).toBe(today());
    expect(row.completedAt).toBeNull();
    const db = getDb(env.DB);
    const [child] = await db.select().from(todos).where(eq(todos.id, CHILD));
    expect(child.completed).toBe(true);
  });
});

// #891: link processing writes a todo on the server (the fetched page title,
// the bump that carries its link card, the notes clean-up) while the device
// may still be editing it. A rename beats a fetched title whatever the stamps,
// a placeholder never undoes one, and a device edit made during the link write
// applies even though its stamp is older.
describe("Sync — edits made while a link is processed", () => {
  const USER = "user_test_123";
  const LINK = "https://example.com/article";
  const PLACEHOLDER = "Check example.com";
  const PAGE_TITLE = "A page worth reading";

  // Stored stamps are whole seconds, so keep every stamp in whole seconds
  // well apart: before the link write, during it, and the link write itself
  // (now).
  const secondsAgo = (s: number) =>
    new Date((Math.floor(Date.now() / 1000) - s) * 1000);

  beforeEach(async () => {
    await cleanDb();
    resetUrlMetadataMock();
    mockVerifyToken.mockReset();
    mockVerifyToken.mockResolvedValue({ sub: USER });
    await seedUser();
  });

  async function getTodo(id: string) {
    const [todo] = await getDb(env.DB)
      .select()
      .from(todos)
      .where(eq(todos.id, id));
    return todo;
  }

  async function thisWeekListId() {
    const [list] = await getDb(env.DB)
      .select({ id: lists.id })
      .from(lists)
      .where(and(eq(lists.userId, USER), eq(lists.systemKind, "thisWeek")));
    return list.id;
  }

  /** A todo shared in as a bare link a minute ago, its link fetched. */
  async function seedSharedLink(title = PLACEHOLDER) {
    const id = crypto.randomUUID();
    const before = secondsAgo(60);
    await seedTodo(id, USER, { title, updatedAt: before, createdAt: before });
    const url = await seedTodoUrl(id, LINK);
    return { id, url, before };
  }

  /** The fetch and what follows it: the retitle, or else the bump. */
  async function processLinks(
    todo: { id: string; url: { id: string } },
    metadata: { title?: string } = {},
  ) {
    mockFetchUrlMetadata(metadata);
    await finishTodoLinks(getDb(env.DB), env, USER, [
      { id: todo.url.id, todoId: todo.id, url: LINK },
    ]);
  }

  /** What iOS sends: the whole row, every time. */
  function deviceChange(
    id: string,
    updatedAt: Date,
    fields: Record<string, unknown> = {},
  ) {
    return {
      id,
      title: PLACEHOLDER,
      notes: null,
      completed: false,
      position: "a0",
      dueDate: null,
      updatedAt: updatedAt.toISOString(),
      ...fields,
    };
  }

  describe("a fetched title", () => {
    it("loses to a rename older than it, and the rename reaches every client", async () => {
      const todo = await seedSharedLink();
      await processLinks(todo, { title: PAGE_TITLE });
      const retitled = await getTodo(todo.id);
      expect(retitled.title).toBe(PAGE_TITLE);
      expect(retitled.titleSource).toBe("link");

      const renamedAt = secondsAgo(30);
      const res = await syncRequest({
        lastSyncedAt: renamedAt.toISOString(),
        changes: [deviceChange(todo.id, renamedAt, { title: "Read later" })],
      });
      const body = await res.json<any>();

      const stored = await getTodo(todo.id);
      expect(stored.title).toBe("Read later");
      expect(stored.titleSource).toBeNull();
      expect(stored.updatedAt.getTime()).toBeGreaterThanOrEqual(
        retitled.updatedAt.getTime(),
      );
      expectStampedDuringSync(stored.updatedAt, body.syncedAt);
      expect(body.todos.map((t: any) => t.title)).toEqual(["Read later"]);
      expect(body.conflicts).toEqual([]);
    });

    it("loses to a rename even when an edit that wasn't a link write landed after it", async () => {
      const todo = await seedSharedLink();
      await processLinks(todo, { title: PAGE_TITLE });
      await completeOutsideSync(todo.id);

      const res = await syncRequest({
        changes: [
          deviceChange(todo.id, secondsAgo(30), { title: "Read later" }),
        ],
      });
      const body = await res.json<any>();

      const stored = await getTodo(todo.id);
      expect(stored.title).toBe("Read later");
      expect(stored.titleSource).toBeNull();
      expect(stored.completed).toBe(true);
      expectStampedDuringSync(stored.updatedAt, body.syncedAt);
      expect(body.conflicts).toEqual([]);
    });

    it("isn't undone by an older change that still carries the placeholder", async () => {
      const todo = await seedSharedLink();
      await processLinks(todo, { title: PAGE_TITLE });

      await syncRequest({
        changes: [deviceChange(todo.id, secondsAgo(30))],
      });

      const stored = await getTodo(todo.id);
      expect(stored.title).toBe(PAGE_TITLE);
      expect(stored.titleSource).toBe("link");
    });

    it("isn't undone by a newer change that still carries the placeholder, which applies otherwise", async () => {
      const todo = await seedSharedLink();
      await processLinks(todo, { title: PAGE_TITLE });

      const res = await syncRequest({
        changes: [deviceChange(todo.id, new Date(), { completed: true })],
      });
      const body = await res.json<any>();

      const stored = await getTodo(todo.id);
      expect(stored.title).toBe(PAGE_TITLE);
      expect(stored.titleSource).toBe("link");
      expect(stored.completed).toBe(true);
      expectStampedDuringSync(stored.updatedAt, body.syncedAt);
      expect(body.todos[0].title).toBe(PAGE_TITLE);
    });

    // #1065: the Apple apps shorten a long fetched title on the device, and
    // need to tell it from one the user chose to do it.
    it("tells clients it came from the link, until a device shortens it for good", async () => {
      const longPost =
        "A post long enough that its whole text makes a title nobody would write, well past eighty characters";
      const todo = await seedSharedLink();
      await processLinks(todo, { title: longPost });

      const pulled = await syncRequest({ changes: [] });
      const [fetched] = (await pulled.json<any>()).todos;
      expect(fetched.title).toBe(longPost);
      expect(fetched.titleFromLink).toBe(true);

      const shortTitle = "A post that runs long";
      const res = await syncRequest({
        changes: [deviceChange(todo.id, new Date(), { title: shortTitle })],
      });
      const body = await res.json<any>();
      expect(body.todos[0].title).toBe(shortTitle);
      expect(body.todos[0].titleFromLink).toBe(false);
      expect(body.conflicts).toEqual([]);

      // A later pass over the link (a retry, another sync of it) doesn't put
      // the post's text back.
      expect(await applyLinkTitle(getDb(env.DB), todo.id)).toBeNull();
      await processLinks(todo, { title: longPost });
      const stored = await getTodo(todo.id);
      expect(stored.title).toBe(shortTitle);
      expect(stored.titleSource).toBeNull();
    });

    it("stays when the device sends it back with another edit", async () => {
      const todo = await seedSharedLink();
      await processLinks(todo, { title: PAGE_TITLE });

      await syncRequest({
        changes: [
          deviceChange(todo.id, new Date(), {
            title: PAGE_TITLE,
            completed: true,
          }),
        ],
      });

      const stored = await getTodo(todo.id);
      expect(stored.title).toBe(PAGE_TITLE);
      expect(stored.titleSource).toBe("link");
      expect(stored.completed).toBe(true);
    });
  });

  describe("an edit made on the device while the link was processed", () => {
    async function expectEditApplied(
      id: string,
      editedAt: Date,
      fields: Record<string, unknown> = {},
    ) {
      const listId = await thisWeekListId();
      const res = await syncRequest({
        changes: [
          deviceChange(id, editedAt, {
            completed: true,
            dueDate: "2026-12-10T00:00:00.000Z",
            notes: "Before Friday",
            listId,
            ...fields,
          }),
        ],
      });
      const body = await res.json<any>();

      const stored = await getTodo(id);
      expect(stored.completed).toBe(true);
      expect(stored.dueDate?.toISOString()).toBe("2026-12-10T00:00:00.000Z");
      expect(stored.notes).toBe("Before Friday");
      expect(stored.listId).toBe(listId);
      expectStampedDuringSync(stored.updatedAt, body.syncedAt);
      expect(stored.linkBaseUpdatedAt).toBeNull();
      expect(body.conflicts).toEqual([]);
      return stored;
    }

    it("survives the bump that carries the link card", async () => {
      const todo = await seedSharedLink("Read this");
      await processLinks(todo);
      const bumped = await getTodo(todo.id);
      expect(bumped.title).toBe("Read this");
      expect(bumped.linkBaseUpdatedAt?.getTime()).toBe(todo.before.getTime());

      await expectEditApplied(todo.id, secondsAgo(30), { title: "Read this" });
    });

    it("survives the retitle, which keeps the page's title", async () => {
      const todo = await seedSharedLink();
      await processLinks(todo, { title: PAGE_TITLE });

      const stored = await expectEditApplied(todo.id, secondsAgo(30));
      expect(stored.title).toBe(PAGE_TITLE);
    });

    it("survives the notes clean-up, which strips the link again", async () => {
      const todo = await seedSharedLink("Read this");
      const notes = `URL: ${LINK}`;
      // The first sync carries the link in the notes; it's stored already, so
      // nothing is fetched, and the clean-up is the link write.
      await syncRequest({
        changes: [
          deviceChange(todo.id, secondsAgo(45), { title: "Read this", notes }),
        ],
      });
      const cleaned = await getTodo(todo.id);
      expect(cleaned.notes).toBeNull();
      expect(cleaned.linkBaseUpdatedAt).not.toBeNull();

      const listId = await thisWeekListId();
      const res = await syncRequest({
        changes: [
          deviceChange(todo.id, secondsAgo(30), {
            title: "Read this",
            notes,
            completed: true,
            listId,
          }),
        ],
      });
      const body = await res.json<any>();

      const stored = await getTodo(todo.id);
      expect(stored.completed).toBe(true);
      expect(stored.listId).toBe(listId);
      expect(stored.notes).toBeNull();
      expect(body.conflicts).toEqual([]);
      const links = await getDb(env.DB)
        .select()
        .from(todoUrls)
        .where(eq(todoUrls.todoId, todo.id));
      expect(links).toHaveLength(1);
    });

    it("deletes the todo", async () => {
      const todo = await seedSharedLink("Read this");
      await processLinks(todo);

      await syncRequest({
        changes: [{ id: todo.id, deleted: true, updatedAt: secondsAgo(30) }],
      });

      expect(await getTodo(todo.id)).toBeUndefined();
    });
  });

  describe("still loses", () => {
    it("to an edit after the link write that wasn't one", async () => {
      const todo = await seedSharedLink("Read this");
      await processLinks(todo);
      await getDb(env.DB)
        .update(todos)
        .set({ notes: "From the web", updatedAt: new Date() })
        .where(eq(todos.id, todo.id));
      expect((await getTodo(todo.id)).linkBaseUpdatedAt).toBeNull();

      const res = await syncRequest({
        changes: [
          deviceChange(todo.id, secondsAgo(30), {
            title: "Read this",
            notes: "From the device",
          }),
        ],
      });
      const body = await res.json<any>();

      expect((await getTodo(todo.id)).notes).toBe("From the web");
      expect(body.conflicts).toHaveLength(1);
    });

    it("when it's older than the todo's stamp from before the link write", async () => {
      const todo = await seedSharedLink("Read this");
      await processLinks(todo);

      const res = await syncRequest({
        changes: [
          deviceChange(todo.id, secondsAgo(90), {
            title: "Read this",
            completed: true,
          }),
        ],
      });
      const body = await res.json<any>();

      expect((await getTodo(todo.id)).completed).toBe(false);
      expect(body.conflicts).toHaveLength(1);
    });
  });

  it("any write that isn't link processing clears the link mark", async () => {
    const todo = await seedSharedLink("Read this");
    await processLinks(todo);
    expect((await getTodo(todo.id)).linkBaseUpdatedAt).not.toBeNull();

    await completeOutsideSync(todo.id);

    expect((await getTodo(todo.id)).linkBaseUpdatedAt).toBeNull();
  });

  it("the retitle leaves a title renamed while it read the links", async () => {
    const todo = await seedSharedLink();
    const db = getDb(env.DB);
    await db
      .update(todoUrls)
      .set({ fetchStatus: "fetched", title: PAGE_TITLE })
      .where(eq(todoUrls.id, todo.url.id));

    // applyLinkTitle reads the title, then the links, then writes. The rename
    // lands just before the links read runs.
    let selects = 0;
    const racing = new Proxy(db, {
      get(target, prop, receiver) {
        if (prop !== "select") return Reflect.get(target, prop, receiver);
        return (...args: any[]) => {
          const builder: any = (target.select as any)(...args);
          selects += 1;
          if (selects !== 2) return builder;
          const from = builder.from.bind(builder);
          builder.from = (table: any) => {
            const query = from(table);
            const run = query.then.bind(query);
            query.then = (ok: any, fail: any) =>
              target
                .update(todos)
                .set({ ...userTitle("Read later"), updatedAt: new Date() })
                .where(eq(todos.id, todo.id))
                .then(() => run(ok, fail));
            return query;
          };
          return builder;
        };
      },
    });

    expect(await applyLinkTitle(racing, todo.id)).toBeNull();
    expect(selects).toBe(2);
    const stored = await getTodo(todo.id);
    expect(stored.title).toBe("Read later");
    expect(stored.titleSource).toBeNull();
  });
});

// #890: a delete leaves a tombstone, so an offline edit older than the delete
// can't bring the todo back, and the writes carry their own time check.
describe("Sync tombstones", () => {
  const USER = "user_test_123";
  const TODO = "89000000-0000-4000-8000-000000000001";
  const SUBTASK = "89000000-0000-4000-8000-000000000002";
  const OTHER = "89000000-0000-4000-8000-000000000003";
  const LIST = "89000000-0000-4000-8000-0000000000aa";
  const EDITED_AT = new Date("2026-12-01T09:55:00.000Z");
  const CREATED_AT = new Date("2026-12-01T09:00:00.000Z");
  const DELETED_AT = new Date("2026-12-01T10:00:00.000Z");
  const LATER = new Date("2026-12-01T10:05:00.000Z");

  beforeEach(async () => {
    await cleanDb();
    mockVerifyToken.mockReset();
    mockVerifyToken.mockResolvedValue({ sub: USER });
    await seedUser();
  });

  async function rowsFor(id: string) {
    return getDb(env.DB).select().from(todos).where(eq(todos.id, id));
  }

  async function syncDelete(id: string, at = DELETED_AT) {
    const res = await syncRequest({
      changes: [{ id, deleted: true, updatedAt: at.toISOString() }],
    });
    expect(res.status).toBe(200);
  }

  it("records a sync delete, and its subtasks, at the change's time", async () => {
    await seedTodo(TODO, USER, { updatedAt: CREATED_AT });
    await seedTodo(SUBTASK, USER, { parentId: TODO, updatedAt: CREATED_AT });

    await syncDelete(TODO);

    expect(await rowsFor(TODO)).toHaveLength(0);
    expect(await rowsFor(SUBTASK)).toHaveLength(0);
    expect((await getTombstone(TODO))?.deletedAt).toEqual(DELETED_AT);
    expect((await getTombstone(SUBTASK))?.deletedAt).toEqual(DELETED_AT);
  });

  it("doesn't bring back a todo for an offline edit older than its delete", async () => {
    await seedTodo(TODO, USER, { updatedAt: CREATED_AT });
    await syncDelete(TODO);

    const res = await syncRequest({
      changes: [
        {
          id: TODO,
          title: "Edited offline",
          updatedAt: EDITED_AT.toISOString(),
        },
      ],
    });
    expect(res.status).toBe(200);
    const body = await res.json<any>();

    expect(body.todos.find((t: any) => t.id === TODO)).toBeUndefined();
    expect(body.conflicts).toEqual([
      {
        id: TODO,
        resolution: "remote",
        localUpdatedAt: EDITED_AT.toISOString(),
        remoteUpdatedAt: DELETED_AT.toISOString(),
      },
    ]);
    expect(await rowsFor(TODO)).toHaveLength(0);
    expect(await getTombstone(TODO)).toBeDefined();
  });

  it("doesn't bring back a todo for an edit in the same second as its delete", async () => {
    await seedTodo(TODO, USER, { updatedAt: CREATED_AT });
    await syncDelete(TODO);

    const res = await syncRequest({
      changes: [
        {
          id: TODO,
          title: "Same second",
          updatedAt: new Date(DELETED_AT.getTime() + 500).toISOString(),
        },
      ],
    });
    const body = await res.json<any>();
    expect(body.conflicts).toHaveLength(1);
    expect(await rowsFor(TODO)).toHaveLength(0);
  });

  it("brings back a todo for an edit newer than its delete, and drops the tombstone", async () => {
    await seedTodo(TODO, USER, { updatedAt: CREATED_AT });
    await syncDelete(TODO);

    const res = await syncRequest({
      changes: [
        { id: TODO, title: "Edited later", updatedAt: LATER.toISOString() },
      ],
    });
    expect(res.status).toBe(200);
    const body = await res.json<any>();

    const returned = body.todos.find((t: any) => t.id === TODO);
    expect(returned?.title).toBe("Edited later");
    expect(body.conflicts).toEqual([]);
    expect(await getTombstone(TODO)).toBeUndefined();
  });

  it("keeps a todo gone when its list was deleted, and applies the rest of the sync", async () => {
    await getDb(env.DB)
      .insert(lists)
      .values({ id: LIST, userId: USER, name: "Records", position: "b0" });
    await seedTodo(TODO, USER, { listId: LIST, updatedAt: CREATED_AT });

    const deleted = await SELF.fetch(`http://localhost/lists/${LIST}`, {
      method: "DELETE",
      headers: AUTH_HEADER,
    });
    expect(deleted.status).toBe(200);
    const tombstone = await getTombstone(TODO);
    expect(tombstone).toBeDefined();

    // Edited after the list was deleted, by a device that hadn't heard.
    const editedAt = new Date(Date.now() + 60_000);
    const res = await syncRequest({
      changes: [
        {
          id: TODO,
          title: "Edited after",
          listId: LIST,
          updatedAt: editedAt.toISOString(),
        },
        { id: OTHER, title: "Unrelated", updatedAt: editedAt.toISOString() },
      ],
    });
    expect(res.status).toBe(200);
    const body = await res.json<any>();

    expect(body.conflicts).toEqual([
      {
        id: TODO,
        resolution: "remote",
        localUpdatedAt: editedAt.toISOString(),
        remoteUpdatedAt: tombstone?.deletedAt.toISOString(),
      },
    ]);
    expect(await rowsFor(TODO)).toHaveLength(0);
    expect(await getTombstone(TODO)).toBeDefined();
    expect(body.todos.map((t: any) => t.id)).toEqual([OTHER]);
  });

  it("keeps a subtask gone when its parent was deleted, and applies the rest of the sync", async () => {
    await seedTodo(TODO, USER, { updatedAt: CREATED_AT });
    await seedTodo(SUBTASK, USER, { parentId: TODO, updatedAt: CREATED_AT });
    await syncDelete(TODO);

    const res = await syncRequest({
      changes: [
        {
          id: SUBTASK,
          parentId: TODO,
          title: "Subtask edited later",
          updatedAt: LATER.toISOString(),
        },
        { id: OTHER, title: "Unrelated", updatedAt: LATER.toISOString() },
      ],
    });
    expect(res.status).toBe(200);
    const body = await res.json<any>();

    expect(body.conflicts).toEqual([
      {
        id: SUBTASK,
        resolution: "remote",
        localUpdatedAt: LATER.toISOString(),
        remoteUpdatedAt: DELETED_AT.toISOString(),
      },
    ]);
    expect(await rowsFor(SUBTASK)).toHaveLength(0);
    expect(await getTombstone(SUBTASK)).toBeDefined();
    expect(body.todos.map((t: any) => t.id)).toEqual([OTHER]);
  });

  it("brings back a subtask whose parent comes back in the same sync", async () => {
    await seedTodo(TODO, USER, { updatedAt: CREATED_AT });
    await seedTodo(SUBTASK, USER, { parentId: TODO, updatedAt: CREATED_AT });
    await syncDelete(TODO);

    const res = await syncRequest({
      changes: [
        // Subtask first: sync applies parents first anyway.
        {
          id: SUBTASK,
          parentId: TODO,
          title: "Subtask",
          updatedAt: LATER.toISOString(),
        },
        { id: TODO, title: "Parent", updatedAt: LATER.toISOString() },
      ],
    });
    const body = await res.json<any>();
    expect(body.conflicts).toEqual([]);
    expect(body.todos.map((t: any) => t.id).sort()).toEqual([TODO, SUBTASK]);
    expect(await getTombstone(SUBTASK)).toBeUndefined();
  });

  // The Workers runtime can't pause a request between its read and its
  // write, so these hand the guarded writes a stale snapshot's change
  // against a row another request has since made newer.
  describe("guarded writes", () => {
    it("an update doesn't overwrite a newer row", async () => {
      await seedTodo(TODO, USER, { title: "Newer", updatedAt: LATER });
      const db = getDb(env.DB);

      const lost = await writeTodoUpdate(
        db,
        USER,
        TODO,
        { updatedAt: EDITED_AT },
        { title: "Stale" },
      );

      expect(lost).toEqual({
        id: TODO,
        resolution: "remote",
        localUpdatedAt: EDITED_AT,
        remoteUpdatedAt: LATER,
      });
      const [row] = await rowsFor(TODO);
      expect(row.title).toBe("Newer");
      expect(row.updatedAt).toEqual(LATER);
    });

    it("an update writes a row no newer than the change", async () => {
      await seedTodo(TODO, USER, { title: "Older", updatedAt: CREATED_AT });

      const lost = await writeTodoUpdate(
        getDb(env.DB),
        USER,
        TODO,
        { updatedAt: EDITED_AT },
        { title: "Edited" },
      );

      expect(lost).toBeNull();
      const [row] = await rowsFor(TODO);
      expect(row.title).toBe("Edited");
      expect(row.updatedAt).toEqual(EDITED_AT);
    });

    it("a delete doesn't remove a newer row, and leaves no tombstone", async () => {
      await seedTodo(TODO, USER, { updatedAt: LATER });

      const lost = await writeTodoDelete(getDb(env.DB), USER, TODO, {
        updatedAt: DELETED_AT,
      });

      expect(lost?.remoteUpdatedAt).toEqual(LATER);
      expect(await rowsFor(TODO)).toHaveLength(1);
      expect(await getTombstone(TODO)).toBeUndefined();
    });
  });
});

// Times are stored in whole seconds, so the server can't order two edits made
// in one second: the one it gets last wins. Devices then converge on that copy
// (takesServerCopy in src/shared/src/sync-merge.ts, decided 2026-12-09).
describe("Sync — two edits in one second", () => {
  beforeEach(async () => {
    await cleanDb();
    mockVerifyToken.mockReset();
    mockVerifyToken.mockResolvedValue({ sub: "user_test_123" });
    await seedUser();
  });

  for (const [first, second] of [
    [900, 200],
    [200, 900],
  ] as const) {
    it(`keeps the edit it gets last (.${first} then .${second})`, async () => {
      const id = crypto.randomUUID();
      const base = Math.floor(Date.now() / 1000) * 1000 - 60_000;
      await seedTodo(id, "user_test_123", {
        title: "Seed",
        updatedAt: new Date(base - 10_000),
      });
      const at = (ms: number) => new Date(base + ms).toISOString();

      await syncRequest({ changes: [{ id, title: "First", updatedAt: at(first) }] });
      const res = await syncRequest({
        changes: [{ id, title: "Second", updatedAt: at(second) }],
      });
      const body = await res.json<any>();

      expect(body.conflicts).toEqual([]);
      const returned = body.todos.find((t: any) => t.id === id);
      expect(returned.title).toBe("Second");
      // The copy every device takes: the second, in whole seconds.
      expect(new Date(returned.updatedAt).getTime()).toBe(base);
    });
  }
});

// Undo of a parent's Done: reopening the parent reopens every subtask, so the
// apps send each subtask's own state with it (TodoSnapshot.restore on the
// iPhone). Subtasks apply after their parent, so the ones done before stay done.
describe("Sync — Undo of a parent's Done", () => {
  beforeEach(async () => {
    await cleanDb();
    mockVerifyToken.mockReset();
    mockVerifyToken.mockResolvedValue({ sub: "user_test_123" });
    await seedUser();
  });

  it("keeps a subtask that was done before Done", async () => {
    const t = Math.floor(Date.now() / 1000) * 1000 - 600_000;
    const at = (ms: number) => new Date(t + ms).toISOString();
    const [pack, passport, charger] = [
      crypto.randomUUID(),
      crypto.randomUUID(),
      crypto.randomUUID(),
    ];
    await seedTodo(pack, "user_test_123", { title: "Pack", updatedAt: new Date(t) });
    await seedTodo(passport, "user_test_123", {
      title: "Passport",
      parentId: pack,
      completed: true,
      updatedAt: new Date(t),
    });
    await seedTodo(charger, "user_test_123", {
      title: "Charger",
      parentId: pack,
      updatedAt: new Date(t),
    });

    await syncRequest({
      changes: [{ id: pack, completed: true, updatedAt: at(10_000) }],
    });
    const res = await syncRequest({
      changes: [
        // Sent subtasks first: the server still applies the parent first.
        { id: passport, parentId: pack, completed: true, updatedAt: at(20_001) },
        { id: charger, parentId: pack, completed: false, updatedAt: at(20_001) },
        { id: pack, completed: false, updatedAt: at(20_000) },
      ],
    });
    const body = await res.json<any>();
    const done = (id: string) => body.todos.find((x: any) => x.id === id).completed;

    expect(done(pack)).toBe(false);
    expect(done(passport)).toBe(true);
    expect(done(charger)).toBe(false);
  });
});
