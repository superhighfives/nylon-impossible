import { relations, sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

// Recurrence rule attached to a todo: a frequency and, for monthly and yearly
// repeats, the day of the month it falls on (1–31), so a repeat on the 31st
// comes back on the 31st after a short month clamps it to the 30th or 28th.
// Older rows have no `day`; their due date's day stands in until the next
// write records it (`withRepeatDay`). The JSON shape leaves room for future
// fields (interval, byDay, etc.) without a migration.
export type RecurrenceFrequency = "daily" | "weekly" | "monthly" | "yearly";
export type Recurrence = { frequency: RecurrenceFrequency; day?: number };

// Users table
export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    // Appearance preference, synced across devices. "system" follows the OS.
    theme: text("theme", { enum: ["light", "dark", "system"] })
      .notNull()
      .default("system"),
    // IANA identifier (e.g. "America/New_York"). Drives the aging sweep's
    // per-account "local midnight" calculation.
    timezone: text("timezone").notNull().default("UTC"),
    // When true, clients keep `timezone` in step with the device zone (web via
    // `Intl`, iOS via `TimeZone.current`). Picking a zone by hand in Settings
    // sets it false so a travelling device stops overwriting the choice.
    timezoneAuto: integer("timezone_auto", { mode: "boolean" })
      .notNull()
      .default(true),
    // The most recent aging sweep that moved anything for this user, and how
    // many todos it moved each way. Clients show it as Today's overnight note
    // ("2 moved to This week overnight"). A sweep that moves nothing leaves
    // these alone, so the note always describes the last real move.
    lastSweepAt: integer("last_sweep_at", { mode: "timestamp" }),
    lastSweepMovedToThisWeek: integer("last_sweep_moved_to_this_week")
      .notNull()
      .default(0),
    lastSweepMovedToSomeday: integer("last_sweep_moved_to_someday")
      .notNull()
      .default(0),
    // Set by Disconnect Gmail (`DELETE /users/me/gmail`). While it's set, the
    // Gmail panel doesn't link a Google account to this user by matching email
    // (`resolveNylonUser`, step 2); connecting from the panel's "Connect Nylon"
    // card clears it.
    gmailDisconnectedAt: integer("gmail_disconnected_at", {
      mode: "timestamp",
    }),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`)
      .$onUpdate(() => new Date()),
  },
  // Unique so one email maps to at most one user row. Guards against duplicate
  // accounts if the same email ever arrives under a different auth (Clerk) id.
  (table) => [uniqueIndex("idx_users_email").on(table.email)],
);

// Todos table
export const todos = sqliteTable(
  "todos",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Parent todo id for subtasks. Null for top-level todos. Self-referential;
    // one level only (a subtask cannot itself have subtasks). Immutable after
    // creation — subtasks are permanently bound to their parent. Deleting a
    // parent cascades to its children.
    parentId: text("parent_id").references((): AnySQLiteColumn => todos.id, {
      onDelete: "cascade",
    }),
    // Which list this todo belongs to (Today/This week/Someday, or a custom
    // list). A todo belongs to exactly one list. Independent of dueDate —
    // list membership never implies or derives a due date, and vice versa.
    listId: text("list_id")
      .notNull()
      .references(() => lists.id, { onDelete: "cascade" }),
    // When listId last changed (manual drag, creation, or the aging sweep).
    // Drives the "how long has this been in This week" demotion rule, since
    // listId alone carries no entry timestamp.
    listEnteredAt: integer("list_entered_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    title: text("title").notNull(),
    completed: integer("completed", { mode: "boolean" })
      .notNull()
      .default(false),
    // When a repeating todo is "completed" it isn't persisted as done (the
    // dueDate rolls forward instead); this records the moment it was checked so
    // the UI can briefly show it as done (and offer Undo) before it derives
    // back to active. Null for todos that have
    // never been completed-as-a-repeat.
    completedAt: integer("completed_at", { mode: "timestamp" }),
    position: text("position").notNull().default("a0"),
    notes: text("notes"),
    dueDate: integer("due_date", { mode: "timestamp" }),
    recurrence: text("recurrence", { mode: "json" }).$type<Recurrence>(),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`)
      .$onUpdate(() => new Date()),
    // Pinned todos render above unpinned ones and are reordered within their
    // own tier only. Clears back to false when the todo is completed. The
    // column is still called `sticky` (the old word) — renaming the property
    // in code avoids a table rebuild for a cosmetic change.
    pinned: integer("sticky", { mode: "boolean" }).notNull().default(false),
    // "link" when the title was written by link processing (`applyLinkTitle`,
    // the page's title in place of a "Check x.com" placeholder), null when the
    // user chose it. A device's rename beats a fetched title whatever the
    // timestamps, and a placeholder never undoes one (`/todos/sync`). Every
    // write of a title the user chose sets it back to null: a new title writer
    // should spread `userTitle()` rather than set `title` alone. Not sent to
    // clients.
    titleSource: text("title_source", { enum: ["link"] }),
    // The row's `updatedAt` from before link processing last wrote it (the
    // retitle, the bump that carries a link card, the notes clean-up). Non-null
    // means the newest write was link processing, so `/todos/sync` still
    // applies a device change made in between, even though its stamp is older.
    // Any other write clears it through `$onUpdate`, which Drizzle applies to
    // every update that doesn't set the column. Not sent to clients.
    linkBaseUpdatedAt: integer("link_base_updated_at", {
      mode: "timestamp",
    }).$onUpdate(() => sql`null`),
    // When the server last wrote the row, in whole seconds: the delta pull's
    // cursor (`/todos/sync`, `lastSyncedAt`). Set by the database, not by
    // code: triggers on `todos` (migration 0010) stamp `unixepoch()` on every
    // insert and update, so every write path is covered, old workers mid-deploy
    // included. `updatedAt` stays the client's edit time, which last write
    // wins compares; this is the server's commit time, which the pull needs.
    // Nullable only because Drizzle has to know about it; every row has one.
    // Not sent to clients.
    changedAt: integer("changed_at", { mode: "timestamp" }),
  },
  (table) => [
    index("idx_todos_user_id").on(table.userId),
    // The delta pull: a user's todos changed at or after a cursor.
    index("idx_todos_user_changed_at").on(table.userId, table.changedAt),
    index("idx_todos_user_position").on(table.userId, table.position),
    // Sibling lookups/ordering for subtasks, scoped per user to match the
    // (user_id, parent_id) grouping.
    index("idx_todos_user_parent_position").on(
      table.userId,
      table.parentId,
      table.position,
    ),
    // List-scoped ordering — the index the drag reorder and per-list fetch
    // actually use.
    index("idx_todos_user_list_position").on(
      table.userId,
      table.listId,
      table.position,
    ),
  ],
);

/**
 * The columns a title the user chose writes: the title, and no fetched-title
 * mark, so link processing's title never comes back over it (#891).
 */
export function userTitle(title: string) {
  return { title, titleSource: null };
}

// Links a Google identity (from the Gmail side-panel add-on) to a Nylon Clerk
// user. The add-on runs as a Google identity; card actions need the matching
// Clerk `userId` to reuse the same create/list/update code paths as the REST
// API. Keyed on the Google `sub` (stable per-user), with the verified email
// kept for the auto-link fast path and for support/debugging.
export const gmailAddonLinks = sqliteTable(
  "gmail_addon_links",
  {
    googleSub: text("google_sub").primaryKey(),
    clerkUserId: text("clerk_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
  },
  (table) => [index("idx_gmail_addon_links_clerk_user").on(table.clerkUserId)],
);

// Lists table. Three system lists per user (Today/This week/Someday,
// kind = "system", fixed first-three order) plus unlimited user-named
// custom lists (kind = "custom"). A todo belongs to exactly one list via
// todos.listId.
export const lists = sqliteTable(
  "lists",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    kind: text("kind", { enum: ["system", "custom"] })
      .notNull()
      .default("custom"),
    // Which built-in bucket this is, for system lists only. Null for custom
    // lists — never collides under idx_lists_user_system_kind since SQLite
    // treats multiple NULLs as distinct.
    systemKind: text("system_kind", {
      enum: ["today", "thisWeek", "someday"],
    }),
    position: text("position").notNull().default("a0"),
    // Your list's column is left off a wide board's row. Null or false means
    // shown; system lists are never hidden. Nullable so it needs no backfill
    // and no later contract migration.
    columnHidden: integer("column_hidden", { mode: "boolean" }),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`)
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index("idx_lists_user_id").on(table.userId),
    uniqueIndex("idx_lists_user_system_kind").on(
      table.userId,
      table.systemKind,
    ),
  ],
);

// Todo URLs with fetched metadata
export const todoUrls = sqliteTable(
  "todo_urls",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    todoId: text("todo_id")
      .notNull()
      .references(() => todos.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    title: text("title"),
    description: text("description"),
    siteName: text("site_name"),
    favicon: text("favicon"),
    image: text("image"),
    // Whether to render the fetched preview (page title/description) for this
    // URL. When false, clients show just the raw URL instead. Defaults to true
    // so existing URLs keep their rich preview.
    showPreview: integer("show_preview", { mode: "boolean" })
      .notNull()
      .default(true),
    position: text("position").notNull().default("a0"),
    fetchStatus: text("fetch_status", {
      enum: ["pending", "fetched", "failed"],
    })
      .notNull()
      .default("pending"),
    fetchedAt: integer("fetched_at", { mode: "timestamp" }),
    createdAt: integer("created_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`),
    updatedAt: integer("updated_at", { mode: "timestamp" })
      .notNull()
      .default(sql`(unixepoch())`)
      .$onUpdate(() => new Date()),
  },
  (table) => [index("idx_todo_urls_todo").on(table.todoId)],
);

// One personal, read-only API token per user, for `/v1`. Only the SHA-256 hex
// of the token is kept: it's shown once, and a lost one is regenerated, not
// recovered. Regenerating replaces the row (unique on user_id).
export const apiTokens = sqliteTable("api_tokens", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: integer("created_at", { mode: "timestamp" })
    .notNull()
    .default(sql`(unixepoch())`),
  // Null until first use. Written at most once an hour, so reads don't each
  // cost a D1 write.
  lastUsedAt: integer("last_used_at", { mode: "timestamp" }),
});

// One-use tickets for opening the live-sync WebSocket, so a session token
// never goes in the /ws URL. Only the SHA-256 hex is kept. A ticket is issued
// by POST /ws/ticket, deleted by its first use at GET /ws, and refused after
// `expires_at` (30 seconds); expired rows are swept on each issue.
export const wsTickets = sqliteTable(
  "ws_tickets",
  {
    ticketHash: text("ticket_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("idx_ws_tickets_expires_at").on(table.expiresAt)],
);

// One row per deleted todo, so a stale edit from a device that was offline
// when it was deleted can't bring it back through /todos/sync's create path.
// `deleted_at` is compared against a change's `updatedAt`: a change at or
// before it is refused, a newer one re-creates the todo and removes the row.
// Not a foreign key to `todos`, since the todo is gone. Rows older than 90
// days are swept by the API's hourly cron (`tombstones.ts`).
export const todoTombstones = sqliteTable(
  "todo_tombstones",
  {
    todoId: text("todo_id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    deletedAt: integer("deleted_at", { mode: "timestamp" }).notNull(),
  },
  (table) => [index("idx_todo_tombstones_deleted_at").on(table.deletedAt)],
);

// Relations (for relational query API)
export const usersRelations = relations(users, ({ many }) => ({
  todos: many(todos),
  lists: many(lists),
}));

export const todosRelations = relations(todos, ({ one, many }) => ({
  user: one(users, {
    fields: [todos.userId],
    references: [users.id],
  }),
  parent: one(todos, {
    fields: [todos.parentId],
    references: [todos.id],
    relationName: "subtasks",
  }),
  subtasks: many(todos, { relationName: "subtasks" }),
  list: one(lists, {
    fields: [todos.listId],
    references: [lists.id],
  }),
  todoUrls: many(todoUrls),
}));

export const listsRelations = relations(lists, ({ one, many }) => ({
  user: one(users, {
    fields: [lists.userId],
    references: [users.id],
  }),
  todos: many(todos),
}));

export const todoUrlsRelations = relations(todoUrls, ({ one }) => ({
  todo: one(todos, {
    fields: [todoUrls.todoId],
    references: [todos.id],
  }),
}));

// Type exports
export type User = typeof users.$inferSelect;
export type Todo = typeof todos.$inferSelect;
export type List = typeof lists.$inferSelect;
export type TodoUrl = typeof todoUrls.$inferSelect;
export type ApiToken = typeof apiTokens.$inferSelect;
export type WsTicket = typeof wsTickets.$inferSelect;
export type TodoTombstone = typeof todoTombstones.$inferSelect;
