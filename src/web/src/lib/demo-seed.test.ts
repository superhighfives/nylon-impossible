import {
  DEMO_SEED_TODOS,
  demoSeedRows,
  SYSTEM_LISTS,
} from "@nylon-impossible/shared/demo-seed";
import { describe, expect, it } from "vitest";

// The web and API workers both insert these rows, so this pins what a new
// demo account gets whichever worker provisions it.
describe("demoSeedRows", () => {
  // Late in a UTC day, so a due date counted from local time would slip.
  const now = new Date("2026-12-31T23:30:00Z");
  const lists = SYSTEM_LISTS.map((l) => ({
    id: `list-${l.systemKind}`,
    systemKind: l.systemKind,
  }));

  it("puts each demo todo in its list, in declared order", () => {
    const { todos } = demoSeedRows("user_1", lists, now);

    expect(todos.map((t) => [t.listId, t.title])).toEqual(
      SYSTEM_LISTS.flatMap((l) =>
        DEMO_SEED_TODOS.filter((t) => t.list === l.systemKind).map((t) => [
          `list-${l.systemKind}`,
          t.title,
        ]),
      ),
    );
    for (const list of lists) {
      const positions = todos
        .filter((t) => t.listId === list.id)
        .map((t) => t.position);
      expect(positions).toEqual([...positions].sort());
      expect(new Set(positions).size).toBe(positions.length);
    }
    expect(todos.every((t) => t.userId === "user_1")).toBe(true);
    expect(todos.every((t) => t.createdAt === now)).toBe(true);
  });

  it("skips todos whose list the user doesn't have", () => {
    const { todos } = demoSeedRows("user_1", [lists[0]], now);
    expect(todos.map((t) => t.title)).toEqual(
      DEMO_SEED_TODOS.filter((t) => t.list === "today").map((t) => t.title),
    );
  });

  it("makes due dates calendar days at UTC midnight", () => {
    const { todos } = demoSeedRows("user_1", lists, now);
    const due = Object.fromEntries(
      todos.map((t) => [t.title, t.dueDate?.toISOString() ?? null]),
    );

    expect(due["Finish quarterly report"]).toBe("2026-12-31T00:00:00.000Z");
    expect(due["Book dentist appointment"]).toBe("2027-01-03T00:00:00.000Z");
    expect(due["Read 'Atomic Habits'"]).toBeNull();
  });

  it("attaches each todo's links to it, in order, with their fetch state", () => {
    const { todos, todoUrls } = demoSeedRows("user_1", lists, now);
    const titleOf = new Map(todos.map((t) => [t.id, t.title]));

    expect(
      todoUrls.map((u) => [titleOf.get(u.todoId), u.url, u.fetchStatus]),
    ).toEqual(
      todos.flatMap((t) =>
        (DEMO_SEED_TODOS.find((s) => s.title === t.title)?.urls ?? []).map(
          (u) => [
            t.title,
            u.url,
            u.fetchStatus ?? (u.title ? "fetched" : "pending"),
          ],
        ),
      ),
    );

    const talk = todoUrls.filter(
      (u) => titleOf.get(u.todoId) === "Prep the conference talk",
    );
    expect(talk.map((u) => u.position)).toEqual(
      [...talk.map((u) => u.position)].sort(),
    );
    expect(
      todoUrls.find((u) => u.url.startsWith("https://www.namecheap.com"))
        ?.showPreview,
    ).toBe(false);
    for (const u of todoUrls) {
      expect(u.fetchedAt).toBe(u.fetchStatus === "fetched" ? now : null);
    }
  });
});
