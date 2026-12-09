import {
  SYNC_CHANGES_MAX,
  TEXT_URL_PATTERN,
  TODO_NOTES_MAX,
  toDueDay,
} from "@nylon-impossible/shared";
import { chunkForD1 } from "@nylon-impossible/shared/d1";
import {
  getSystemListId,
  getUserTimezone,
  verifyListOwnership,
} from "@nylon-impossible/shared/queries";
import {
  placementForDueDate,
  withRepeatDay,
} from "@nylon-impossible/shared/recurrence";
import {
  loadUrlsByTodoId,
  serializeTodo,
  serializeUrl,
} from "@nylon-impossible/shared/serialize";
import {
  cascadeCompletion,
  effectiveRecurrence,
  rollForward,
} from "@nylon-impossible/shared/todo-rules";
import { deleteTodos } from "@nylon-impossible/shared/tombstones";
import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import type { Context } from "hono";
import { z } from "zod/v4";
import {
  and,
  asc,
  type Db,
  eq,
  getDb,
  gte,
  inArray,
  isNotNull,
  lists,
  lte,
  or,
  sql,
  type Todo,
  todos,
  todoTombstones,
  todoUrls,
  userTitle,
} from "../lib/db";
import { ensureUser } from "../lib/ensure-user";
import { apiError, apiValidationError, readJsonBody } from "../lib/errors";
import { listIdSchema } from "../lib/list-id";
import { pinnedRequestFields, resolvePinned } from "../lib/pinned";
import {
  finishTodoLinks,
  insertTodoUrls,
  linkWriteStamp,
} from "../lib/process-todo";
import {
  extractUrlsFromText,
  isPlaceholderTitle,
  truncateTitle,
} from "../lib/url-helpers";
import type { Env } from "../types";

const recurrenceSchema = z.object({
  frequency: z.enum(["daily", "weekly", "monthly", "yearly"]),
  day: z.number().int().min(1).max(31).optional(),
});

// Sync request schema
const syncRequestSchema = z.object({
  lastSyncedAt: z.union([z.null(), z.coerce.date()]).optional(),
  changes: z
    .array(
      z.object({
        id: z.string().uuid(),
        // Parent todo id for subtasks; null/absent for top-level todos. Honoured
        // only on create — parentId is immutable, so it is ignored on update.
        parentId: z.string().uuid().nullable().optional(),
        title: z.string().min(1).optional(),
        notes: z.string().max(TODO_NOTES_MAX).nullable().optional(),
        completed: z.boolean().optional(),
        position: z.string().optional(),
        // Normalized to UTC midnight — due dates are calendar days.
        dueDate: z.coerce.date().transform(toDueDay).nullable().optional(),
        recurrence: recurrenceSchema.nullable().optional(),
        // When a repeat is completed, the client advances dueDate and sends the
        // completion timestamp here (completed stays false). Cleared to null to
        // undo before local midnight.
        completedAt: z.coerce.date().nullable().optional(),
        updatedAt: z.coerce.date(),
        deleted: z.boolean().optional(),
        ...pinnedRequestFields,
        listId: listIdSchema.optional(),
        urls: z
          .array(z.object({ url: z.string().url().max(2048) }))
          .max(10)
          .optional(),
      }),
    )
    // Bounds the per-change D1 work one request can ask for; the apps batch.
    .max(SYNC_CHANGES_MAX),
});

// What the notes clean-up strips once a todo's links are stored: a URL (or an
// iOS share sheet's "URL: …" line) ending at whitespace or the end of the
// notes, with at most one closing punctuation mark before it.
const NOTES_URL_END = String.raw`(?=[)\].,;!?]?\s|$)`;
const NOTES_PREFIXED_URL_REGEX = new RegExp(
  String.raw`URL:\s*${TEXT_URL_PATTERN}*${NOTES_URL_END}`,
  "gi",
);
const NOTES_URL_REGEX = new RegExp(
  `${TEXT_URL_PATTERN}*${NOTES_URL_END}`,
  "gi",
);

type SyncChange = (typeof syncRequestSchema)["_output"]["changes"][number];

interface SyncConflict {
  id: string;
  resolution: "local" | "remote";
  localUpdatedAt: Date;
  remoteUpdatedAt: Date;
}

/** A change older than the stored todo loses to it (last write wins). */
function remoteWins(
  id: string,
  change: SyncChange,
  existing: Todo,
): SyncConflict {
  return {
    id,
    resolution: "remote",
    localUpdatedAt: change.updatedAt,
    remoteUpdatedAt: existing.updatedAt,
  };
}

/**
 * Whether a change older than the stored todo was made while link processing
 * wrote it: the row's newest write was the retitle, the link-card bump or the
 * notes clean-up, and the change is no older than the write before those. The
 * link write is the server's, so it never beats an edit made on the device
 * (#891); the change applies as if it had won.
 */
function madeDuringLinkWrite(change: SyncChange, existing: Todo): boolean {
  return (
    existing.linkBaseUpdatedAt !== null &&
    change.updatedAt >= existing.linkBaseUpdatedAt
  );
}

/**
 * What a change's title does to a title link processing fetched
 * (`titleSource: "link"`), whatever the timestamps:
 *   - "rename": it differs, and isn't a placeholder for any of the todo's
 *     links, so the user typed it. It replaces the fetched title.
 *   - "keep": it's a placeholder, sent by a device that hadn't pulled the
 *     fetched title yet. The fetched title stays.
 * Null when the stored title wasn't fetched, or the change doesn't alter it.
 */
async function fetchedTitleRule(
  db: Db,
  change: SyncChange,
  existing: Todo,
): Promise<"rename" | "keep" | null> {
  if (existing.titleSource !== "link" || !change.title) return null;
  if (truncateTitle(change.title) === existing.title) return null;
  const links = await db
    .select({ url: todoUrls.url })
    .from(todoUrls)
    .where(eq(todoUrls.todoId, existing.id));
  const title = change.title;
  return links.some((link) => isPlaceholderTitle(title, link.url))
    ? "keep"
    : "rename";
}

/**
 * A change, or the move in it, that names a list or parent the server no
 * longer has: deleted on another device, its todos gone with it (#889). It's
 * dropped and reported rather than failing the request, so one stale change
 * can't stop a device syncing. With no row to take a time from, the caller
 * passes the sync time.
 */
function droppedChange(
  id: string,
  change: SyncChange,
  remoteUpdatedAt: Date,
): SyncConflict {
  return {
    id,
    resolution: "remote",
    localUpdatedAt: change.updatedAt,
    remoteUpdatedAt,
  };
}

/**
 * Whether a list id exists in any account. Tells a deleted list (a stale
 * change, dropped) from another account's (refused with list_not_found).
 */
async function listExists(db: Db, listId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: lists.id })
    .from(lists)
    .where(eq(lists.id, listId))
    .limit(1);
  return row !== undefined;
}

/**
 * The conflict for a guarded write that changed no row: the row is newer than
 * the change (or was deleted) by the time the write ran.
 */
async function lostWrite(
  db: Db,
  userId: string,
  id: string,
  change: Pick<SyncChange, "updatedAt">,
): Promise<SyncConflict> {
  const conflict = (remoteUpdatedAt: Date): SyncConflict => ({
    id,
    resolution: "remote",
    localUpdatedAt: change.updatedAt,
    remoteUpdatedAt,
  });
  const [row] = await db
    .select({ updatedAt: todos.updatedAt })
    .from(todos)
    .where(and(eq(todos.id, id), eq(todos.userId, userId)));
  if (row) return conflict(row.updatedAt);
  // Deleted since the read: the delete is what won.
  const [tombstone] = await db
    .select({ deletedAt: todoTombstones.deletedAt })
    .from(todoTombstones)
    .where(
      and(eq(todoTombstones.todoId, id), eq(todoTombstones.userId, userId)),
    );
  return conflict(tombstone?.deletedAt ?? change.updatedAt);
}

/**
 * The time check in the write itself, the same rule the sync applies to the
 * row it read: the change applies to a row no newer than it, or to one whose
 * newest write was link processing's (`madeDuringLinkWrite`). So a request
 * that read the row before another request wrote a newer change can't
 * overwrite it. Any write but link processing's clears `linkBaseUpdatedAt`.
 */
function appliesOver(change: Pick<SyncChange, "updatedAt">) {
  return or(
    lte(todos.updatedAt, change.updatedAt),
    lte(todos.linkBaseUpdatedAt, change.updatedAt),
  );
}

/**
 * Update a todo under `appliesOver`. `values` is built from the row read
 * earlier, and stamps the change's time unless it sets `updatedAt` itself.
 * Returns a conflict when no row changed.
 */
export async function writeTodoUpdate(
  db: Db,
  userId: string,
  id: string,
  change: Pick<SyncChange, "updatedAt">,
  values: Partial<typeof todos.$inferInsert>,
): Promise<SyncConflict | null> {
  const updated = await db
    .update(todos)
    .set({ updatedAt: change.updatedAt, ...values })
    .where(and(eq(todos.id, id), eq(todos.userId, userId), appliesOver(change)))
    .returning({ id: todos.id });
  return updated.length > 0 ? null : lostWrite(db, userId, id, change);
}

/**
 * Delete a todo under `appliesOver`, as `writeTodoUpdate` does, and tombstone
 * it (and its subtasks) at the change's time, so an older edit can't bring it
 * back. A delete that loses writes no tombstone and returns a conflict.
 */
export async function writeTodoDelete(
  db: Db,
  userId: string,
  id: string,
  change: Pick<SyncChange, "updatedAt">,
): Promise<SyncConflict | null> {
  const deleted = await deleteTodos(db, {
    userId,
    where: and(eq(todos.id, id), appliesOver(change)),
    deletedAt: change.updatedAt,
  });
  return deleted.length > 0 ? null : lostWrite(db, userId, id, change);
}

/** A todo whose links need storing. explicitUrls takes priority over regex extraction. */
interface UrlExtraction {
  todoId: string;
  explicitUrls?: string[];
  title?: string;
  notes?: string;
}

/**
 * Queue a todo's links for storing: the change's explicit `urls`, or else any
 * found in its title or notes.
 */
function queueUrls(list: UrlExtraction[], todoId: string, change: SyncChange) {
  if (change.urls && change.urls.length > 0) {
    list.push({ todoId, explicitUrls: change.urls.map((u) => u.url) });
  } else if (
    (change.notes && extractUrlsFromText(change.notes).length > 0) ||
    (change.title && extractUrlsFromText(change.title).length > 0)
  ) {
    list.push({
      todoId,
      title: change.title,
      notes: change.notes ?? undefined,
    });
  }
}

function sortChangesForApply(changes: SyncChange[]) {
  const getRank = (parentId: string | null | undefined) => (parentId ? 1 : 0);
  return changes
    .map((change, originalIndex) => ({ change, originalIndex }))
    .sort((a, b) => {
      const aRank = getRank(a.change.parentId);
      const bRank = getRank(b.change.parentId);
      return aRank === bRank
        ? a.originalIndex - b.originalIndex
        : aRank - bRank;
    });
}

// POST /todos/sync - Bidirectional sync
export async function syncTodos(c: Context<Env>) {
  const json = await readJsonBody(c);
  if (!json.ok) return json.response;
  const parsed = syncRequestSchema.safeParse(json.body);

  if (!parsed.success) {
    return apiValidationError(c, parsed.error);
  }

  const { lastSyncedAt, changes } = parsed.data;
  const userId = c.get("userId");
  const db = getDb(c.env.DB);
  const conflicts: SyncConflict[] = [];
  // The sync's own time, for the rows it stamps itself (a merged change, a
  // dropped one). Not the next pull's cutoff, which is read with the pull.
  const startedAt = new Date();
  // Looked up at most once per batch — only repeating todos need it.
  let userTimeZone: string | undefined;
  const timeZoneForUser = async () =>
    (userTimeZone ??= await getUserTimezone(db, userId));

  // Ensure user exists before inserting todos (FK constraint). Shared with
  // /users/me so both entry points provision identically.
  if ((await ensureUser(c.env, db, userId)) === "email_conflict") {
    return apiError(c, "email_already_registered");
  }

  // Track todos that need URLs stored.
  const urlExtractionNeeded: UrlExtraction[] = [];

  // 1. Apply client changes (with conflict resolution)
  // Normalize UUIDs to lowercase to match web-generated IDs
  for (const { change, originalIndex: changeIndex } of sortChangesForApply(
    changes,
  )) {
    const normalizedId = change.id.toLowerCase();

    const [existing] = await db
      .select()
      .from(todos)
      .where(and(eq(todos.id, normalizedId), eq(todos.userId, userId)));

    if (change.deleted) {
      // Delete if exists and owned by user
      if (existing) {
        // Last write wins for deletes too, except over a link write, and the
        // tombstone keeps an older edit from re-creating it later.
        if (
          change.updatedAt >= existing.updatedAt ||
          madeDuringLinkWrite(change, existing)
        ) {
          const lost = await writeTodoDelete(db, userId, normalizedId, change);
          if (lost) conflicts.push(lost);
        } else {
          conflicts.push(remoteWins(normalizedId, change, existing));
        }
      }
      // If doesn't exist, nothing to delete
    } else if (existing) {
      // Update existing - last write wins, except that link processing's
      // write never beats the device, and a fetched title follows
      // `fetchedTitleRule` whatever the timestamps.
      const wins = change.updatedAt >= existing.updatedAt;
      const titleRule = await fetchedTitleRule(db, change, existing);
      if (wins || madeDuringLinkWrite(change, existing)) {
        const nextRecurrence = await effectiveRecurrence(
          db,
          userId,
          existing,
          change.recurrence !== undefined
            ? change.recurrence
            : existing.recurrence,
          change.dueDate !== undefined ? change.dueDate : existing.dueDate,
        );
        const nextDueDateValue =
          change.dueDate !== undefined ? change.dueDate : existing.dueDate;
        const completing =
          change.completed === true && existing.completed === false;
        let dueDateToWrite = nextDueDateValue;
        let completedToWrite = change.completed ?? existing.completed;
        // completedAt tracks a repeat's "done until local midnight" state. The
        // client (iOS) stamps it itself when it advances the anchor locally; the
        // server also stamps it on the completed=true path web uses.
        let completedAtToWrite =
          change.completedAt !== undefined
            ? change.completedAt
            : existing.completedAt;
        // Recurring todo being marked complete: advance the anchor, keep the
        // completion flag clear, and stamp completedAt. Mirrors the optimistic
        // client advance.
        let recurrencePlacementListId: string | null = null;
        if (completing && nextRecurrence && nextDueDateValue) {
          const next = await rollForward(db, userId, {
            recurrence: nextRecurrence,
            dueDate: nextDueDateValue,
            now: new Date(),
            timeZone: await timeZoneForUser(),
          });
          dueDateToWrite = next.dueDate;
          completedToWrite = false;
          completedAtToWrite = next.completedAt;
          // The new occurrence goes where placement puts it, unless the client
          // also explicitly moved it in this same change, which wins.
          if (change.listId === undefined) {
            recurrencePlacementListId = next.listId;
          }
        }
        // Completing a pinned todo unpins it, same as the Gmail add-on's
        // `setTodoCompleted` and the web's server functions.
        let pinnedToWrite = resolvePinned(change) ?? existing.pinned;
        if (completing && pinnedToWrite) pinnedToWrite = false;
        // A client-supplied listId only ever passes a UUID-format check at
        // the request boundary — verify it actually belongs to this user
        // before writing it, or a leaked/guessed list id from another
        // account could be pointed at by this todo, and deleting that list
        // would cascade-delete it.
        const ownedListId =
          change.listId !== undefined
            ? await verifyListOwnership(db, userId, change.listId)
            : undefined;
        // A move into a list deleted elsewhere is dropped; the rest of the
        // change saves. The delete only took what was in the list then.
        let moveDropped = false;
        if (change.listId !== undefined && !ownedListId) {
          if (await listExists(db, change.listId)) {
            return apiError(c, "list_not_found");
          }
          moveDropped = true;
        }
        const listIdToWrite =
          ownedListId ?? recurrencePlacementListId ?? existing.listId;
        const listChanged = listIdToWrite !== existing.listId;
        const titleToWrite =
          change.title && titleRule !== "keep"
            ? truncateTitle(change.title)
            : existing.title;
        // When the stored row differs from plain last write wins (an older
        // change applied over a link write, or a fetched title kept), stamp
        // the sync's own time, so the device applies the merged row and other
        // clients pull it.
        const merged = !wins || titleRule === "keep";
        const stamp = moveDropped
          ? new Date(
              Math.max(startedAt.getTime(), change.updatedAt.getTime() + 1000),
            )
          : merged
            ? new Date(
                Math.max(startedAt.getTime(), change.updatedAt.getTime()),
              )
            : change.updatedAt;
        const lost = await writeTodoUpdate(db, userId, normalizedId, change, {
          title: titleToWrite,
          // A title the user chose isn't a fetched one any more.
          titleSource:
            titleToWrite === existing.title ? existing.titleSource : null,
          notes: change.notes !== undefined ? change.notes : existing.notes,
          completed: completedToWrite,
          completedAt: completedAtToWrite,
          position: change.position ?? existing.position,
          dueDate: dueDateToWrite,
          recurrence: nextRecurrence,
          pinned: pinnedToWrite,
          listId: listIdToWrite,
          listEnteredAt: listChanged ? stamp : existing.listEnteredAt,
          updatedAt: stamp,
        });
        if (lost) {
          // A newer change landed after the read above: it wins, and nothing
          // below should act as if this one did.
          conflicts.push(lost);
          continue;
        }
        if (moveDropped) {
          conflicts.push(droppedChange(normalizedId, change, stamp));
        }
        if (
          !existing.parentId &&
          change.completed !== undefined &&
          change.completed !== existing.completed
        ) {
          await cascadeCompletion(
            db,
            userId,
            normalizedId,
            change.completed,
            stamp,
          );
        }
        queueUrls(urlExtractionNeeded, normalizedId, change);
      } else if (titleRule === "rename" && change.title) {
        // The rest lost to a newer edit that wasn't link processing, but a
        // rename still beats a fetched title. Not a conflict: the edit that
        // beat the rest is the user's own.
        await db
          .update(todos)
          .set({
            ...userTitle(truncateTitle(change.title)),
            updatedAt: startedAt,
          })
          .where(eq(todos.id, normalizedId));
      } else {
        conflicts.push(remoteWins(normalizedId, change, existing));
      }
    } else {
      // Create new
      if (change.title) {
        const parentId = change.parentId?.toLowerCase() ?? null;
        // A deleted todo leaves a tombstone. A change no newer than the delete
        // can't bring it back, and neither can a newer one whose list (or
        // parent) has gone since: the todo stays gone and the device that
        // sent it drops it, because it isn't in the response.
        const [tombstone] = await db
          .select({ deletedAt: todoTombstones.deletedAt })
          .from(todoTombstones)
          .where(
            and(
              eq(todoTombstones.todoId, normalizedId),
              eq(todoTombstones.userId, userId),
            ),
          );
        const refused: SyncConflict | null = tombstone
          ? {
              id: normalizedId,
              resolution: "remote",
              localUpdatedAt: change.updatedAt,
              remoteUpdatedAt: tombstone.deletedAt,
            }
          : null;
        // Tombstones hold whole seconds, so compare the change's at that
        // resolution: a change in the same second as the delete loses.
        if (
          refused &&
          refused.remoteUpdatedAt.getTime() >=
            Math.floor(change.updatedAt.getTime() / 1000) * 1000
        ) {
          conflicts.push(refused);
          continue;
        }
        let parentListId: string | null = null;
        if (parentId) {
          const [parentTodo] = await db
            .select({
              id: todos.id,
              parentId: todos.parentId,
              listId: todos.listId,
            })
            .from(todos)
            .where(and(eq(todos.id, parentId), eq(todos.userId, userId)))
            .limit(1);
          // A parent deleted elsewhere (or another account's, which this
          // per-user query can't see either) takes the subtask with it. A
          // tombstoned subtask reports its own delete.
          if (!parentTodo) {
            conflicts.push(
              refused ?? droppedChange(normalizedId, change, startedAt),
            );
            continue;
          }
          if (parentTodo.parentId !== null) {
            return apiError(c, "validation_failed", {
              message:
                "parentId must reference one of the user's top-level todos",
              details: [
                {
                  path: ["changes", changeIndex, "parentId"],
                  message:
                    "parentId must reference one of the user's top-level todos",
                },
              ],
            });
          }
          parentListId = parentTodo.listId;
        }
        // Subtasks are implicitly scoped to their parent's list — no
        // independent list membership. A new recurring todo (which always
        // has a due date) is placed by that due date's distance instead of
        // defaulting to Today. Other top-level todos default to Today.
        const isRecurring = !parentId && change.recurrence && change.dueDate;
        // A client-supplied listId only ever passes a UUID-format check at
        // the request boundary — verify ownership before writing it.
        const ownedCreateListId = change.listId
          ? await verifyListOwnership(db, userId, change.listId)
          : null;
        if (change.listId && !ownedCreateListId) {
          if (refused) {
            conflicts.push(refused);
            continue;
          }
          if (await listExists(db, change.listId)) {
            return apiError(c, "list_not_found");
          }
          // Added offline to a list deleted elsewhere: it goes with the list.
          conflicts.push(droppedChange(normalizedId, change, startedAt));
          continue;
        }
        const listId =
          parentListId ??
          ownedCreateListId ??
          (isRecurring && change.dueDate
            ? await getSystemListId(
                db,
                userId,
                placementForDueDate(
                  change.dueDate,
                  new Date(),
                  await timeZoneForUser(),
                ),
              )
            : null) ??
          (await getSystemListId(db, userId, "today"));
        if (!listId) {
          return apiError(c, "list_not_found");
        }
        const insert = db.insert(todos).values({
          id: normalizedId,
          userId,
          parentId,
          listId,
          listEnteredAt: change.updatedAt,
          title: truncateTitle(change.title),
          notes: change.notes ?? null,
          completed: change.completed ?? false,
          completedAt: change.completedAt ?? null,
          position: change.position ?? generateKeyBetween(null, null),
          dueDate: change.dueDate ?? null,
          // A subtask never recurs (recurrence is top-level only).
          recurrence:
            parentId || !change.recurrence
              ? null
              : withRepeatDay(change.recurrence, change.dueDate ?? null),
          pinned: resolvePinned(change) ?? false,
          createdAt: change.updatedAt,
          updatedAt: change.updatedAt,
        });
        if (tombstone) {
          // Newer than the delete: last write wins, and the tombstone goes
          // with the re-create, so a later delete starts afresh.
          await db.batch([
            insert,
            db
              .delete(todoTombstones)
              .where(eq(todoTombstones.todoId, normalizedId)),
          ]);
        } else {
          await insert;
        }
        // Adding a subtask to a recurring parent clears the parent's recurrence
        // (mutually exclusive; the explicit subtask wins). The isNotNull guard
        // means we only write — and bump updatedAt — when there's one to clear.
        if (parentId) {
          await db
            .update(todos)
            .set({ recurrence: null, updatedAt: change.updatedAt })
            .where(
              and(
                eq(todos.id, parentId),
                eq(todos.userId, userId),
                isNotNull(todos.recurrence),
              ),
            );
        }
        queueUrls(urlExtractionNeeded, normalizedId, change);
      }
    }
  }

  // 1b. Extract URLs from titles and descriptions (e.g. iOS share sheet stores "URL: https://...")
  if (urlExtractionNeeded.length > 0) {
    const now = new Date();
    const urlsToFetch: Array<{ id: string; todoId: string; url: string }> = [];

    // Batch-fetch all existing URLs for these todos, chunked to stay within
    // D1's bound-param cap (a large import can need URL extraction for far more
    // than 100 todos at once).
    const extractionTodoIds = urlExtractionNeeded.map((t) => t.todoId);
    const existingUrlRows: {
      todoId: string;
      url: string;
      position: string;
    }[] = [];
    for (const chunkIds of chunkForD1(extractionTodoIds)) {
      const rows = await db
        .select({
          todoId: todoUrls.todoId,
          url: todoUrls.url,
          position: todoUrls.position,
        })
        .from(todoUrls)
        .where(inArray(todoUrls.todoId, chunkIds))
        .orderBy(asc(todoUrls.position));
      existingUrlRows.push(...rows);
    }

    // Group by todoId for O(1) lookup
    const existingByTodo = new Map<
      string,
      { urls: Set<string>; lastPosition: string | null }
    >();
    for (const row of existingUrlRows) {
      let entry = existingByTodo.get(row.todoId);
      if (!entry) {
        entry = { urls: new Set(), lastPosition: null };
        existingByTodo.set(row.todoId, entry);
      }
      entry.urls.add(row.url);
      entry.lastPosition = row.position; // rows are ordered, so last wins
    }

    for (const { todoId, explicitUrls, title, notes } of urlExtractionNeeded) {
      const extractedUrls = explicitUrls
        ? Array.from(new Set(explicitUrls))
        : [
            ...new Set([
              ...(title ? extractUrlsFromText(title) : []),
              ...(notes ? extractUrlsFromText(notes) : []),
            ]),
          ];
      if (extractedUrls.length === 0) continue;

      const existing = existingByTodo.get(todoId) ?? {
        urls: new Set(),
        lastPosition: null,
      };
      const newUrls = extractedUrls.filter((url) => !existing.urls.has(url));

      if (newUrls.length > 0) {
        // Generate positions after the last existing position to avoid collisions
        const urlPositions = generateNKeysBetween(
          existing.lastPosition,
          null,
          newUrls.length,
        );
        const urlRows = newUrls.map((url, i) => {
          const id = crypto.randomUUID();
          urlsToFetch.push({ id, todoId, url });
          return {
            id,
            todoId,
            url,
            position: urlPositions[i],
            fetchStatus: "pending" as const,
            createdAt: now,
            updatedAt: now,
          };
        });
        await insertTodoUrls(db, urlRows);
      }

      // Strip the stored links out of the notes, including ones stored
      // already: a device change made while the link was processed applies
      // over the clean-up and can put the link back (#891).
      if (!explicitUrls && notes) {
        const cleanedNotes =
          notes
            .replace(NOTES_PREFIXED_URL_REGEX, "")
            .replace(NOTES_URL_REGEX, "")
            .trim() || null;
        if (newUrls.length > 0 || cleanedNotes !== notes) {
          await db
            .update(todos)
            .set({ notes: cleanedNotes, ...linkWriteStamp(now) })
            .where(eq(todos.id, todoId));
        }
      }
    }

    if (urlsToFetch.length > 0) {
      // Fetching bumps each parent todo so the new metadata lands on the next
      // pull, and renames any todo still carrying a "Check {domain}"
      // placeholder — which is how a link shared in from the iOS share sheet
      // ends up titled after the page rather than its domain.
      c.executionCtx.waitUntil(finishTodoLinks(db, c.env, userId, urlsToFetch));
    }
  }

  // 2. Fetch the todos the server has written since lastSyncedAt (or all of
  // them on a first sync), and the cutoff for the next pull. The cutoff is the
  // database's own second, read in the same batch (one transaction) as the
  // todos: D1 runs one write at a time, and triggers stamp `changedAt` with
  // the same clock, so anything committed after this read is stamped at or
  // after it. `>=` because stamps are whole seconds: a row written in the
  // cutoff's own second comes back again next time rather than never.
  const [[cutoff], serverTodos] = await db.batch([
    db.all<{ now: number }>(sql`select unixepoch() as now`),
    db
      .select()
      .from(todos)
      .where(
        and(
          eq(todos.userId, userId),
          // Drizzle binds a timestamp column's Date as whole seconds, so the
          // cursor is floored to match the stamps.
          lastSyncedAt ? gte(todos.changedAt, lastSyncedAt) : undefined,
        ),
      )
      .orderBy(todos.createdAt),
  ]);
  const syncedAt = new Date(cutoff.now * 1000);

  // 3. Fetch all URLs for the returned todos
  const urlsByTodoId = await loadUrlsByTodoId(
    db,
    serverTodos.map((t) => t.id),
  );

  return c.json({
    todos: serverTodos.map((todo) => ({
      ...serializeTodo(todo),
      urls: (urlsByTodoId.get(todo.id.toLowerCase()) ?? []).map(serializeUrl),
    })),
    syncedAt: syncedAt.toISOString(),
    conflicts,
  });
}
