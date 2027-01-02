import { generateNKeysBetween } from "fractional-indexing";
import type { todos, todoUrls } from "./schema";

// Demo data for non-production environments. When one of these accounts
// first provisions in local dev or a preview, its freshly-created app is
// seeded with a realistic set of todos so it isn't an empty shell. Matched
// by Clerk email so callers don't need each account's dev-instance Clerk id.
// Shared between the API worker (src/api/src/lib/ensure-user.ts) and the web
// worker (src/web/src/lib/lists.ts) — each provisions users independently
// (web-only signups never touch the API), so this is the single place the
// data itself is defined to keep the two from drifting apart.
export const DEMO_SEED_EMAILS = new Set([
  "marketing@nylonimpossible.com",
  "hi@charliegleason.com",
]);

export type DemoSeedListKind = "today" | "thisWeek" | "someday";

// The system lists provisioned for every new user, in fixed order. The API
// worker (ensureUser) and the web worker (ensureSystemLists) both create them.
export const SYSTEM_LISTS: readonly {
  name: string;
  systemKind: DemoSeedListKind;
}[] = [
  { name: "Today", systemKind: "today" },
  { name: "This week", systemKind: "thisWeek" },
  { name: "Someday", systemKind: "someday" },
];

// A single attached link. `fetchStatus` defaults to "fetched" when a `title`
// is given, otherwise "pending" — set it explicitly to seed a failed fetch or
// a still-pending one with a title already present (shouldn't normally
// happen, but the UI needs to survive it).
export type DemoSeedUrl = {
  url: string;
  title?: string;
  description?: string;
  siteName?: string;
  favicon?: string;
  image?: string;
  showPreview?: boolean;
  fetchStatus?: "pending" | "fetched" | "failed";
};

export type DemoSeedTodo = {
  list: DemoSeedListKind;
  title: string;
  notes?: string;
  completed?: boolean;
  dueInDays?: number;
  urls?: DemoSeedUrl[];
};

export const DEMO_SEED_TODOS: DemoSeedTodo[] = [
  {
    list: "today",
    title: "Finish quarterly report",
    notes: "Needs sign-off from the finance team before end of month",
    dueInDays: 0,
  },
  { list: "today", title: "Buy groceries for the week", completed: true },
  {
    // URL-only todo (title === the raw URL) with a long fetched tweet body —
    // exercises the compact social card's wrapping with a long author name
    // and multi-line tweet text.
    list: "today",
    title: "https://x.com/ashishksingh/status/1881234567890123456",
    urls: [
      {
        url: "https://x.com/ashishksingh/status/1881234567890123456",
        title: "Ashishkumar Singh (@ashishksingh)",
        description:
          "Here is vanilla Opencode TUI running on purely Cloudflare Durable Objects. On a posix OS running inside a DO. There are patterns and anti-patterns when it comes to using DOs, but with the right architecture, I believe nothing truly is impossible with them. Eg, DOs have a 128 mb",
        siteName: "x.com",
        fetchStatus: "fetched",
      },
    ],
  },
  {
    // URL-only todo again — renders as just the bordered favicon+title chip,
    // no separate title line, with a title long enough to truncate.
    list: "today",
    title: "https://github.com/superhighfives/nylon-impossible/issues/482",
    urls: [
      {
        url: "https://github.com/superhighfives/nylon-impossible/issues/482",
        title:
          "iOS: recover instead of crashing when local storage is corrupted",
        siteName: "GitHub",
        favicon: "https://github.githubassets.com/favicons/favicon.svg",
        fetchStatus: "fetched",
      },
    ],
  },
  {
    // URL-only, still mid-fetch — exercises UrlPreviewCard's pending/loader
    // state instead of a title.
    list: "today",
    title: "https://x.com/mitchellh/status/2089111740395270615",
    urls: [{ url: "https://x.com/mitchellh/status/2089111740395270615" }],
  },
  { list: "thisWeek", title: "Book dentist appointment", dueInDays: 3 },
  { list: "thisWeek", title: "Reply to the design feedback thread" },
  {
    // Real title with two attached links, one of which overflows into the
    // "+1 link" summary.
    list: "thisWeek",
    title: "Prep the conference talk",
    urls: [
      {
        url: "https://x.com/markphelps/status/1877654321098765432",
        title: "Mark Phelps (@markphelps)",
        description:
          "Just finished the deck for next week's talk, slides are looking good https://t.co/5n7e9iAJ0T",
        siteName: "x.com",
        fetchStatus: "fetched",
      },
      {
        url: "https://github.com/deverjarvis/lathe",
        title: "deverjarvis/lathe",
        description: "A tutorial generator for slide decks.",
        siteName: "GitHub",
        fetchStatus: "fetched",
      },
    ],
  },
  {
    // Fetch failed outright — no title/siteName ever came back, so the chip
    // falls back to the bare hostname.
    list: "thisWeek",
    title: "Check longforgottendomain.example",
    urls: [
      {
        url: "https://longforgottendomain.example/posts/why-this-404s",
        fetchStatus: "failed",
      },
    ],
  },
  {
    // Preview explicitly turned off — collapses to the raw-URL chip variant.
    list: "thisWeek",
    title: "Renew the domain before it lapses",
    urls: [
      {
        url: "https://www.namecheap.com/domains/registration/results/?domain=nylonimpossible.com",
        title: "Domain Registration - Namecheap",
        siteName: "namecheap.com",
        fetchStatus: "fetched",
        showPreview: false,
      },
    ],
  },
  { list: "someday", title: "Read 'Atomic Habits'" },
  { list: "someday", title: "Plan the autumn hiking trip" },
  {
    list: "someday",
    title: "Watch this talk later",
    urls: [{ url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }],
  },
];

/**
 * The rows that seed a just-provisioned demo account: DEMO_SEED_TODOS spread
 * across the user's system lists with fractional positions in declared order,
 * and each todo's links. Due dates are calendar days at UTC midnight, counted
 * from `now`, so the seed never goes stale. Pure apart from fresh ids: each
 * worker chunks the rows with `chunkForD1` and inserts them itself.
 */
export function demoSeedRows(
  userId: string,
  systemLists: readonly { id: string; systemKind: string | null }[],
  now: Date,
): {
  todos: (typeof todos.$inferInsert)[];
  todoUrls: (typeof todoUrls.$inferInsert)[];
} {
  const seeded = systemLists.flatMap((list) => {
    const seeds = DEMO_SEED_TODOS.filter((t) => t.list === list.systemKind);
    const positions = generateNKeysBetween(null, null, seeds.length);
    return seeds.map((t, i) => ({
      seed: t,
      row: {
        id: crypto.randomUUID(),
        userId,
        listId: list.id,
        title: t.title,
        notes: t.notes ?? null,
        completed: t.completed ?? false,
        position: positions[i],
        dueDate:
          t.dueInDays === undefined
            ? null
            : new Date(
                Date.UTC(
                  now.getUTCFullYear(),
                  now.getUTCMonth(),
                  now.getUTCDate() + t.dueInDays,
                ),
              ),
        createdAt: now,
        updatedAt: now,
      },
    }));
  });

  const urlRows = seeded.flatMap(({ seed, row }) => {
    const urls = seed.urls ?? [];
    const positions = generateNKeysBetween(null, null, urls.length);
    return urls.map((u, j) => {
      const fetchStatus = u.fetchStatus ?? (u.title ? "fetched" : "pending");
      return {
        id: crypto.randomUUID(),
        todoId: row.id,
        url: u.url,
        title: u.title ?? null,
        description: u.description ?? null,
        siteName: u.siteName ?? null,
        favicon: u.favicon ?? null,
        image: u.image ?? null,
        showPreview: u.showPreview ?? true,
        position: positions[j],
        fetchStatus,
        fetchedAt: fetchStatus === "fetched" ? now : null,
        createdAt: now,
        updatedAt: now,
      };
    });
  });

  return { todos: seeded.map(({ row }) => row), todoUrls: urlRows };
}
