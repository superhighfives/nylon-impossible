import { env } from "cloudflare:test";
import {
  cascadeCompletion,
  effectiveRecurrence,
  rollForward,
} from "@nylon-impossible/shared/todo-rules";
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { getDb, lists, todos } from "../../src/lib/db";
import { cleanDb, seedTodo, seedUser } from "../helpers";

// Direct coverage for the shared rules both workers call (API sync, v1 and
// the Gmail add-on; the web's updateTodo).

const USER = "user_test_123";
const OTHER = "user_other";
const PARENT = "11111111-1111-1111-1111-111111111111";
const CHILD = "22222222-2222-2222-2222-222222222222";
const CHILD_2 = "33333333-3333-3333-3333-333333333333";
const LONE = "44444444-4444-4444-4444-444444444444";
const OTHER_CHILD = "55555555-5555-5555-5555-555555555555";

const daily = { frequency: "daily" } as const;
const weekly = { frequency: "weekly" } as const;
const monthly = { frequency: "monthly" } as const;

async function systemListId(
  systemKind: "today" | "thisWeek" | "someday",
  userId = USER,
) {
  const [list] = await getDb(env.DB)
    .select({ id: lists.id })
    .from(lists)
    .where(and(eq(lists.userId, userId), eq(lists.systemKind, systemKind)));
  return list.id;
}

async function getTodo(id: string) {
  const [row] = await getDb(env.DB)
    .select()
    .from(todos)
    .where(eq(todos.id, id));
  return row;
}

describe("todo-rules (shared by the API and the web)", () => {
  beforeEach(async () => {
    await cleanDb();
    await seedUser();
  });

  describe("effectiveRecurrence", () => {
    it("returns the candidate for a top-level todo without children", async () => {
      await seedTodo(LONE, USER);
      const result = await effectiveRecurrence(
        getDb(env.DB),
        USER,
        { id: LONE, parentId: null, recurrence: null },
        daily,
        null,
      );
      expect(result).toEqual(daily);
    });

    it("returns null for a subtask", async () => {
      await seedTodo(PARENT, USER);
      await seedTodo(CHILD, USER, { parentId: PARENT });
      const result = await effectiveRecurrence(
        getDb(env.DB),
        USER,
        { id: CHILD, parentId: PARENT, recurrence: null },
        daily,
        null,
      );
      expect(result).toBeNull();
    });

    it("returns null for a todo with a child", async () => {
      await seedTodo(PARENT, USER);
      await seedTodo(CHILD, USER, { parentId: PARENT });
      const result = await effectiveRecurrence(
        getDb(env.DB),
        USER,
        { id: PARENT, parentId: null, recurrence: null },
        daily,
        null,
      );
      expect(result).toBeNull();
    });

    it("returns null when there's no candidate", async () => {
      await seedTodo(LONE, USER);
      const result = await effectiveRecurrence(
        getDb(env.DB),
        USER,
        { id: LONE, parentId: null, recurrence: null },
        null,
        null,
      );
      expect(result).toBeNull();
    });

    it("records a monthly repeat's day from its due date", async () => {
      await seedTodo(LONE, USER);
      const result = await effectiveRecurrence(
        getDb(env.DB),
        USER,
        { id: LONE, parentId: null, recurrence: null },
        { frequency: "monthly" },
        new Date("2027-01-31T00:00:00Z"),
      );
      expect(result).toEqual({ frequency: "monthly", day: 31 });
    });

    it("keeps the stored day when the due date is a clamped occurrence", async () => {
      await seedTodo(LONE, USER);
      const result = await effectiveRecurrence(
        getDb(env.DB),
        USER,
        {
          id: LONE,
          parentId: null,
          recurrence: { frequency: "monthly", day: 31 },
        },
        { frequency: "monthly" },
        new Date("2027-02-28T00:00:00Z"),
      );
      expect(result).toEqual({ frequency: "monthly", day: 31 });
    });
  });

  describe("rollForward", () => {
    const now = new Date("2026-07-20T12:00:00.000Z");
    const due = new Date("2026-07-20T00:00:00.000Z");

    it("places a daily repeat's next day in Today and stamps completedAt", async () => {
      const result = await rollForward(getDb(env.DB), USER, {
        recurrence: daily,
        dueDate: due,
        now,
        timeZone: "UTC",
      });
      expect(result.dueDate.toISOString()).toBe("2026-07-21T00:00:00.000Z");
      expect(result.completedAt).toEqual(now);
      expect(result.listId).toBe(await systemListId("today"));
    });

    it("places a weekly repeat in This week", async () => {
      const result = await rollForward(getDb(env.DB), USER, {
        recurrence: weekly,
        dueDate: due,
        now,
        timeZone: "UTC",
      });
      expect(result.dueDate.toISOString()).toBe("2026-07-27T00:00:00.000Z");
      expect(result.listId).toBe(await systemListId("thisWeek"));
    });

    it("places a monthly repeat in Someday", async () => {
      const result = await rollForward(getDb(env.DB), USER, {
        recurrence: monthly,
        dueDate: due,
        now,
        timeZone: "UTC",
      });
      expect(result.dueDate.toISOString()).toBe("2026-08-20T00:00:00.000Z");
      expect(result.listId).toBe(await systemListId("someday"));
    });

    it("reads today in the user's time zone", async () => {
      // 23:30 UTC on the 20th is already the 21st in Auckland, so a weekly
      // repeat due on the 14th skips the 21st and lands a week out.
      const lateNow = new Date("2026-07-20T23:30:00.000Z");
      const from = new Date("2026-07-14T00:00:00.000Z");
      const db = getDb(env.DB);

      const utc = await rollForward(db, USER, {
        recurrence: weekly,
        dueDate: from,
        now: lateNow,
        timeZone: "UTC",
      });
      expect(utc.dueDate.toISOString()).toBe("2026-07-21T00:00:00.000Z");
      expect(utc.listId).toBe(await systemListId("today"));

      const auckland = await rollForward(db, USER, {
        recurrence: weekly,
        dueDate: from,
        now: lateNow,
        timeZone: "Pacific/Auckland",
      });
      expect(auckland.dueDate.toISOString()).toBe("2026-07-28T00:00:00.000Z");
      expect(auckland.listId).toBe(await systemListId("thisWeek"));
    });

    it("returns a null listId when the user has no such system list", async () => {
      const result = await rollForward(getDb(env.DB), "user_without_lists", {
        recurrence: daily,
        dueDate: due,
        now,
        timeZone: "UTC",
      });
      expect(result.listId).toBeNull();
    });
  });

  describe("cascadeCompletion", () => {
    beforeEach(async () => {
      await seedUser(OTHER, "other@example.com");
      await seedTodo(PARENT, USER);
      await seedTodo(CHILD, USER, { parentId: PARENT });
      await seedTodo(CHILD_2, USER, { parentId: PARENT });
      await seedTodo(LONE, USER);
      // Another user's row pointing at the same parent id must not be touched.
      await seedTodo(OTHER_CHILD, OTHER, { parentId: PARENT });
    });

    it("completes a parent's subtasks with the given updatedAt", async () => {
      const stamp = new Date("2026-07-20T12:34:56.000Z");
      await cascadeCompletion(getDb(env.DB), USER, PARENT, true, stamp);

      for (const id of [CHILD, CHILD_2]) {
        const row = await getTodo(id);
        expect(row.completed).toBe(true);
        expect(row.updatedAt).toEqual(stamp);
        expect(row.completedAt).toBeNull();
      }
      expect((await getTodo(PARENT)).completed).toBe(false);
      expect((await getTodo(LONE)).completed).toBe(false);
      expect((await getTodo(OTHER_CHILD)).completed).toBe(false);
    });

    it("reopens a parent's subtasks", async () => {
      const db = getDb(env.DB);
      await cascadeCompletion(db, USER, PARENT, true, new Date());
      const stamp = new Date("2026-07-21T08:00:00.000Z");
      await cascadeCompletion(db, USER, PARENT, false, stamp);

      for (const id of [CHILD, CHILD_2]) {
        const row = await getTodo(id);
        expect(row.completed).toBe(false);
        expect(row.updatedAt).toEqual(stamp);
      }
    });

    it("leaves another user's rows alone", async () => {
      const before = await getTodo(OTHER_CHILD);
      await cascadeCompletion(getDb(env.DB), USER, PARENT, true, new Date());
      const after = await getTodo(OTHER_CHILD);
      expect(after.completed).toBe(false);
      expect(after.updatedAt).toEqual(before.updatedAt);
    });
  });
});
