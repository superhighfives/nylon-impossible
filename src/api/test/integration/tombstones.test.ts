import {
  createExecutionContext,
  createScheduledController,
  env,
  waitOnExecutionContext,
} from "cloudflare:test";
import {
  deleteTodos,
  TOMBSTONE_TTL_MS,
} from "@nylon-impossible/shared/tombstones";
import { beforeEach, describe, expect, it } from "vitest";
import worker from "../../src";
import { eq, getDb, todos, todoTombstones } from "../../src/lib/db";
import { cleanDb, getTombstone, seedTodo, seedUser } from "../helpers";

// The shared helper behind the web's delete (`src/web/src/server/todos.ts`)
// and Gmail's Undo, and the hourly cleanup (#890).
const USER = "user_test_123";
const OTHER_USER = "user_other_456";
const TODO = "89000000-0000-4000-8000-0000000000b1";
const SUBTASK = "89000000-0000-4000-8000-0000000000b2";
const AT = new Date("2026-12-01T10:00:00.000Z");

describe("deleteTodos", () => {
  beforeEach(async () => {
    await cleanDb();
    await seedUser(USER);
  });

  it("deletes a todo and tombstones it and its subtasks in one batch", async () => {
    await seedTodo(TODO, USER);
    await seedTodo(SUBTASK, USER, { parentId: TODO });
    const db = getDb(env.DB);

    const deleted = await deleteTodos(db, {
      userId: USER,
      where: eq(todos.id, TODO),
      deletedAt: AT,
    });

    expect(deleted).toEqual([TODO]);
    expect(await db.select().from(todos)).toHaveLength(0);
    expect(await getTombstone(TODO)).toEqual({
      todoId: TODO,
      userId: USER,
      deletedAt: AT,
    });
    expect((await getTombstone(SUBTASK))?.deletedAt).toEqual(AT);
  });

  it("keeps the later time when a tombstone already exists", async () => {
    const db = getDb(env.DB);
    const later = new Date(AT.getTime() + 60_000);
    await db
      .insert(todoTombstones)
      .values({ todoId: TODO, userId: USER, deletedAt: later });
    await seedTodo(TODO, USER);

    await deleteTodos(db, {
      userId: USER,
      where: eq(todos.id, TODO),
      deletedAt: AT,
    });

    expect((await getTombstone(TODO))?.deletedAt).toEqual(later);
  });

  it("leaves another user's todo, and writes nothing, when none match", async () => {
    await seedUser(OTHER_USER, "other@example.com");
    await seedTodo(TODO, OTHER_USER);

    const deleted = await deleteTodos(getDb(env.DB), {
      userId: USER,
      where: eq(todos.id, TODO),
      deletedAt: AT,
    });

    expect(deleted).toEqual([]);
    expect(await getTombstone(TODO)).toBeUndefined();
  });

  it("goes with the user when the account is deleted", async () => {
    await seedTodo(TODO, USER);
    await deleteTodos(getDb(env.DB), {
      userId: USER,
      where: eq(todos.id, TODO),
      deletedAt: AT,
    });
    await env.DB.prepare("DELETE FROM users WHERE id = ?").bind(USER).run();
    expect(await getTombstone(TODO)).toBeUndefined();
  });
});

describe("Tombstone cleanup", () => {
  beforeEach(async () => {
    await cleanDb();
    await seedUser(USER);
  });

  it("the hourly cron deletes tombstones older than 90 days", async () => {
    const now = Date.now();
    const db = getDb(env.DB);
    await db.insert(todoTombstones).values([
      {
        todoId: TODO,
        userId: USER,
        deletedAt: new Date(now - TOMBSTONE_TTL_MS - 60_000),
      },
      {
        todoId: SUBTASK,
        userId: USER,
        deletedAt: new Date(now - TOMBSTONE_TTL_MS + 60 * 60_000),
      },
    ]);

    const ctx = createExecutionContext();
    await worker.scheduled?.(
      createScheduledController({ scheduledTime: now, cron: "0 * * * *" }),
      env as never,
      ctx,
    );
    await waitOnExecutionContext(ctx);

    expect(await getTombstone(TODO)).toBeUndefined();
    expect(await getTombstone(SUBTASK)).toBeDefined();
  });
});
