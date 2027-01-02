/**
 * Link processing — attaching the URLs in a todo's text, fetching what's
 * behind them, and naming the todo after what turned up. All deterministic:
 * it's HTTP and string handling, no model involved. Runs for everyone on
 * create, and is what a link's "Try again" (POST /todos/:id/process) re-runs
 * when a fetch didn't land the first time.
 */

import { isPlaceholderTitle } from "@nylon-impossible/shared";
import { chunkForD1 } from "@nylon-impossible/shared/d1";
import * as Sentry from "@sentry/cloudflare";
import { getTableColumns } from "drizzle-orm";
import { generateNKeysBetween } from "fractional-indexing";
import { and, type Db, eq, inArray, sql, todos, todoUrls } from "./db";
import { notifySync } from "./notify-sync";
import { extractUrlsFromText, titleFromUrlMetadata } from "./url-helpers";
import { fetchUrlMetadataResult } from "./url-metadata";

/**
 * The stamp of a write made by link processing rather than by the user: the
 * retitle, the bump that carries a link card to clients, and the sync's notes
 * clean-up. It keeps the row's stamp from before the first of a run of link
 * writes in `linkBaseUpdatedAt` (SQLite reads the old row on the right of a
 * SET), so `/todos/sync` can still apply a device change made in between
 * (#891). Any other write clears it through the column's `$onUpdate`.
 */
export function linkWriteStamp(updatedAt: Date) {
  return {
    updatedAt,
    linkBaseUpdatedAt: sql<Date>`coalesce(${todos.linkBaseUpdatedAt}, ${todos.updatedAt})`,
  };
}

/** A link row queued for fetching. */
export interface TodoLinkRef {
  id: string;
  todoId: string;
  url: string;
}

/** Every column a link row can bind, so a batch of them fits D1's cap. */
const TODO_URL_PARAMS = Object.keys(getTableColumns(todoUrls)).length;

/**
 * Insert link rows in batches D1 accepts. Notes can hold thousands of links,
 * and one `values(...)` binds every column of every row.
 */
export async function insertTodoUrls(
  db: Db,
  rows: (typeof todoUrls.$inferInsert)[],
): Promise<void> {
  for (const batch of chunkForD1(rows, TODO_URL_PARAMS)) {
    await db.insert(todoUrls).values(batch);
  }
}

/** Compare links by normalized href so a trailing slash isn't a new link. */
function normalizeUrl(url: string): string {
  try {
    return new URL(url).href;
  } catch {
    return url;
  }
}

/**
 * Attach any URLs written into a todo's title or notes that aren't stored yet,
 * and flag the links we want (re)fetched as `pending`.
 *
 * Deliberately synchronous in the request that triggers it: flipping rows to
 * `pending` before returning is what gives the client its spinner, since a
 * pending link is the only "working on it" state the sync payload carries.
 * The fetching itself belongs in `fetchTodoLinks`, in the background.
 *
 * `refetch` re-queues links that already have metadata — what an explicit
 * retry means. Without it only links that never landed are retried.
 */
export async function queueTodoLinks(
  db: Db,
  todoId: string,
  todo: { title: string; notes: string | null },
  options: { refetch?: boolean } = {},
): Promise<TodoLinkRef[]> {
  const now = new Date();

  const existing = await db
    .select({
      id: todoUrls.id,
      url: todoUrls.url,
      fetchStatus: todoUrls.fetchStatus,
      position: todoUrls.position,
    })
    .from(todoUrls)
    .where(eq(todoUrls.todoId, todoId))
    .orderBy(todoUrls.position);

  const seen = new Set(existing.map((row) => normalizeUrl(row.url)));
  const newUrls = [
    ...extractUrlsFromText(todo.title),
    ...extractUrlsFromText(todo.notes ?? ""),
  ].filter((url) => {
    const key = normalizeUrl(url);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const queued: TodoLinkRef[] = existing
    .filter((row) => options.refetch === true || row.fetchStatus !== "fetched")
    .map((row) => ({ id: row.id, todoId, url: row.url }));

  // Half the cap per batch leaves room for the SET values beside the ids.
  for (const ids of chunkForD1(
    queued.map((link) => link.id),
    2,
  )) {
    await db
      .update(todoUrls)
      .set({ fetchStatus: "pending", updatedAt: now })
      .where(inArray(todoUrls.id, ids));
  }

  if (newUrls.length > 0) {
    // Positions run after the existing links so a re-process appends rather
    // than shuffling what's already there.
    const positions = generateNKeysBetween(
      existing.at(-1)?.position ?? null,
      null,
      newUrls.length,
    );
    const rows = newUrls.map((url, i) => ({
      id: crypto.randomUUID(),
      todoId,
      url,
      position: positions[i],
      fetchStatus: "pending" as const,
      createdAt: now,
      updatedAt: now,
    }));
    await insertTodoUrls(db, rows);
    queued.push(...rows.map((row) => ({ id: row.id, todoId, url: row.url })));
  }

  return queued;
}

/**
 * Fetch metadata for the given links and write it back, marking each `fetched`
 * or `failed`.
 *
 * A page we couldn't reach at all is `failed` — distinct from one that loaded
 * with no usable tags, which is `fetched` with empty metadata. Clients show
 * only the former as something gone wrong, with a retry.
 */
export async function fetchTodoLinks(
  db: Db,
  links: TodoLinkRef[],
): Promise<void> {
  await Promise.allSettled(
    links.map(async ({ id, url }) => {
      const now = new Date();
      try {
        const { ok, metadata } = await fetchUrlMetadataResult(url);
        if (!ok) {
          await db
            .update(todoUrls)
            .set({ fetchStatus: "failed" as const, updatedAt: now })
            .where(eq(todoUrls.id, id));
          return;
        }
        await db
          .update(todoUrls)
          .set({
            title: metadata.title,
            description: metadata.description,
            siteName: metadata.siteName,
            favicon: metadata.favicon,
            image: metadata.image,
            fetchStatus: "fetched" as const,
            fetchedAt: now,
            updatedAt: now,
          })
          .where(eq(todoUrls.id, id));
      } catch (error) {
        Sentry.captureException(error, { tags: { area: "url-metadata" } });
        await db
          .update(todoUrls)
          .set({ fetchStatus: "failed" as const, updatedAt: now })
          .where(eq(todoUrls.id, id));
      }
    }),
  );
}

/**
 * Name a todo after the link it captured.
 *
 * A todo shared in from a browser or an add bar arrives as nothing but a URL,
 * so it carries a placeholder we generated — "Check x.com", or the raw link.
 * Once the fetch says what's actually there, that placeholder is replaced: a
 * tweet becomes its opening line, a page becomes its title. A title the user
 * wrote is never touched, and neither is a placeholder we couldn't improve on.
 * The title is marked as fetched (`titleSource: "link"`), so a rename the
 * device sends later beats it whatever its stamp (`/todos/sync`).
 *
 * Returns the new title, or null when nothing changed.
 */
export async function applyLinkTitle(
  db: Db,
  todoId: string,
): Promise<string | null> {
  const [todo] = await db
    .select({ title: todos.title })
    .from(todos)
    .where(eq(todos.id, todoId));
  if (!todo) return null;

  const links = await db
    .select({
      url: todoUrls.url,
      title: todoUrls.title,
      description: todoUrls.description,
      siteName: todoUrls.siteName,
      fetchStatus: todoUrls.fetchStatus,
    })
    .from(todoUrls)
    .where(eq(todoUrls.todoId, todoId))
    .orderBy(todoUrls.position);

  // Match the placeholder to the link it was generated from, so a todo with
  // several links doesn't get named after the wrong one.
  const source = links.find(
    (link) =>
      link.fetchStatus === "fetched" &&
      isPlaceholderTitle(todo.title, link.url),
  );
  if (!source) return null;

  const derived = titleFromUrlMetadata(source.url, source);
  if (!derived || derived === todo.title) return null;

  // Only over the title read above: a rename that landed while the links were
  // read is the user's, and stays.
  const written = await db
    .update(todos)
    .set({ title: derived, titleSource: "link", ...linkWriteStamp(new Date()) })
    .where(and(eq(todos.id, todoId), eq(todos.title, todo.title)))
    .returning({ id: todos.id });
  return written.length > 0 ? derived : null;
}

/**
 * Fetch queued links, name their todos after what came back, and poke clients.
 *
 * The tail every link-processing path shares — create, sync, enrich, and the
 * explicit retry — so a link captured from the share sheet ends up
 * with the same title it would have got from anywhere else.
 */
export async function finishTodoLinks(
  db: Db,
  env: { USER_SYNC: DurableObjectNamespace },
  userId: string,
  links: TodoLinkRef[],
): Promise<void> {
  if (links.length === 0) return;

  await fetchTodoLinks(db, links);

  // One sync can carry links for many todos, and they don't depend on each
  // other. `allSettled` so a todo that fails to retitle doesn't cost the rest
  // their bump — or everyone the notify below.
  const now = new Date();
  await Promise.allSettled(
    [...new Set(links.map((link) => link.todoId))].map(async (todoId) => {
      const retitled = await applyLinkTitle(db, todoId);
      // applyLinkTitle already bumped the todo when it renamed it. Otherwise the
      // bump is what carries the new link metadata into the next sync pull.
      if (!retitled) {
        await db
          .update(todos)
          .set(linkWriteStamp(now))
          .where(eq(todos.id, todoId));
      }
    }),
  );

  await notifySync(env, userId);
}
