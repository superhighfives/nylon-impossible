import { serializeList as serializeSharedList } from "@nylon-impossible/shared/serialize";
import { tombstoneTodos } from "@nylon-impossible/shared/tombstones";
import type { Context } from "hono";
import { z } from "zod/v4";
import { and, count, type Db, eq, getDb, lists, todos } from "../lib/db";
import { apiError, apiValidationError, readJsonBody } from "../lib/errors";
import { listIdSchema } from "../lib/list-id";
import { notifySync } from "../lib/notify-sync";
import type { Env } from "../types";

type ListRow = typeof lists.$inferSelect;

function serializeList(list: ListRow) {
  return { ...serializeSharedList(list), id: list.id.toLowerCase() };
}

// The caller's own custom list, or the error to return instead: 404 if it
// isn't theirs (or doesn't exist), 403 if it's a system list.
async function findOwnCustomList(
  c: Context<Env>,
  db: Db,
  listId: string,
  userId: string,
): Promise<{ list: ListRow } | { response: Response }> {
  const [list] = await db
    .select()
    .from(lists)
    .where(and(eq(lists.id, listId), eq(lists.userId, userId)));

  if (!list) return { response: apiError(c, "list_not_found") };
  if (list.kind === "system") {
    return { response: apiError(c, "system_list_immutable") };
  }
  return { list };
}

// GET /lists - all of the user's lists (system + custom), position order
export async function getLists(c: Context<Env>) {
  const db = getDb(c.env.DB);
  const userId = c.get("userId");

  const userLists = await db
    .select()
    .from(lists)
    .where(eq(lists.userId, userId))
    .orderBy(lists.position);

  return c.json(userLists.map(serializeList));
}

const createListSchema = z.object({
  id: listIdSchema.optional(),
  name: z.string().min(1).max(200),
  position: z.string().optional(),
});

// POST /lists - create a custom list. System lists are only ever provisioned
// at account creation (sync.ts) — a client can never create one.
export async function createList(c: Context<Env>) {
  const json = await readJsonBody(c);
  if (!json.ok) return json.response;
  const parsed = createListSchema.safeParse(json.body);
  if (!parsed.success) {
    return apiValidationError(c, parsed.error);
  }

  const db = getDb(c.env.DB);
  const userId = c.get("userId");
  const id = parsed.data.id ?? crypto.randomUUID();
  const now = new Date();

  const [newList] = await db
    .insert(lists)
    .values({
      id,
      userId,
      name: parsed.data.name,
      kind: "custom",
      position: parsed.data.position ?? "a0",
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .returning();

  // The id is already a row: a retry, perhaps in a different case. The
  // caller's own list comes back as it is (200); someone else's is a 409.
  if (!newList) {
    const [existing] = await db
      .select()
      .from(lists)
      .where(and(eq(lists.id, id), eq(lists.userId, userId)));
    if (!existing) return apiError(c, "list_id_taken");
    return c.json(serializeList(existing), 200);
  }

  await notifySync(c.env, userId);

  return c.json(serializeList(newList), 201);
}

const updateListSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  position: z.string().optional(),
  columnHidden: z.boolean().optional(),
});

// PATCH /lists/:id - rename, reposition, hide or show (`columnHidden`) a
// custom list. Rejects system lists.
export async function updateList(c: Context<Env>) {
  const listId = c.req.param("id")?.toLowerCase() ?? "";
  const json = await readJsonBody(c);
  if (!json.ok) return json.response;
  const parsed = updateListSchema.safeParse(json.body);
  if (!parsed.success) {
    return apiValidationError(c, parsed.error);
  }

  const db = getDb(c.env.DB);
  const userId = c.get("userId");

  const found = await findOwnCustomList(c, db, listId, userId);
  if ("response" in found) return found.response;

  const updates: Record<string, unknown> = { updatedAt: new Date() };
  if (parsed.data.name !== undefined) updates.name = parsed.data.name;
  if (parsed.data.position !== undefined)
    updates.position = parsed.data.position;
  if (parsed.data.columnHidden !== undefined)
    updates.columnHidden = parsed.data.columnHidden;

  // Deleted since the check above: nothing comes back.
  const [updated] = await db
    .update(lists)
    .set(updates)
    .where(and(eq(lists.id, listId), eq(lists.userId, userId)))
    .returning();
  if (!updated) return apiError(c, "list_not_found");

  await notifySync(c.env, userId);

  return c.json(serializeList(updated));
}

// DELETE /lists/:id - cascade-deletes the list's todos via the FK. Rejects
// system lists. Returns the todo count so the client can show a "this will
// delete N todos" warning before issuing the delete.
export async function deleteList(c: Context<Env>) {
  const listId = c.req.param("id")?.toLowerCase() ?? "";
  const db = getDb(c.env.DB);
  const userId = c.get("userId");

  const found = await findOwnCustomList(c, db, listId, userId);
  if ("response" in found) return found.response;

  const [{ todoCount }] = await db
    .select({ todoCount: count() })
    .from(todos)
    .where(eq(todos.listId, listId));

  // Tombstone each todo in the list in the same batch; the FK cascade
  // deletes them.
  await db.batch([
    tombstoneTodos(db, {
      userId,
      where: eq(todos.listId, listId),
      deletedAt: new Date(),
    }),
    db.delete(lists).where(eq(lists.id, listId)),
  ]);

  await notifySync(c.env, userId);

  return c.json({ success: true, deletedTodoCount: todoCount });
}
