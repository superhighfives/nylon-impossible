import { describe, expect, it, vi } from "vitest";

// connectGmailAddon (the panel's "Connect Nylon" card, #924) records the link
// through the shared recordGmailAddonLink, which must also clear
// `users.gmail_disconnected_at`, or Disconnect Gmail would keep the panel's
// email fast path off for good. The API's integration tests run the same
// function against real D1; this checks the statements the web sends.

interface Sent {
  sql: string;
  params: unknown[];
}

/** A D1 binding that records what drizzle sends and answers with nothing. */
function recordingD1() {
  const sent: Sent[] = [];
  const statement = (sql: string) => {
    const entry: Sent = { sql, params: [] };
    const stmt = {
      bind: (...params: unknown[]) => {
        entry.params = params;
        return stmt;
      },
      run: async () => ({ success: true, results: [], meta: {} }),
      all: async () => ({ success: true, results: [], meta: {} }),
      raw: async () => [],
      first: async () => null,
      entry,
    };
    return stmt;
  };
  const d1 = {
    prepare: vi.fn(statement),
    batch: vi.fn(async (stmts: { entry: Sent }[]) => {
      for (const s of stmts) sent.push(s.entry);
      return stmts.map(() => ({ success: true, results: [], meta: {} }));
    }),
  };
  return { d1, sent };
}

describe("connectGmailAddon's link", () => {
  it("upserts the link and clears gmail_disconnected_at in one batch", async () => {
    const { getDbClient } = await import("@/lib/db");
    const { recordGmailAddonLink } = await import(
      "@nylon-impossible/shared/gmail-link"
    );
    const { d1, sent } = recordingD1();
    // biome-ignore lint/suspicious/noExplicitAny: a stand-in D1 binding
    const db = getDbClient(d1 as any);

    await recordGmailAddonLink(db, {
      googleSub: "google-sub-abc",
      clerkUserId: "user_1",
      email: "sam@gmail.com",
    });

    expect(d1.batch).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(2);
    const [link, user] = sent;
    expect(link.sql).toMatch(/^insert into "gmail_addon_links"/);
    expect(link.sql).toMatch(
      /on conflict \("gmail_addon_links"\."google_sub"\) do update/,
    );
    expect(link.params).toEqual(
      expect.arrayContaining(["google-sub-abc", "user_1", "sam@gmail.com"]),
    );
    expect(user.sql).toMatch(
      /^update "users" set "gmail_disconnected_at" = \?/,
    );
    expect(user.sql).toMatch(/where "users"\."id" = \?$/);
    expect(user.params[0]).toBeNull();
    expect(user.params.at(-1)).toBe("user_1");
  });

  it("is what the connect server function records", async () => {
    const source = await import("../gmail-addon.ts?raw").then(
      (m) => m.default as string,
    );
    expect(source).toContain("recordGmailAddonLink(db, {");
  });
});
