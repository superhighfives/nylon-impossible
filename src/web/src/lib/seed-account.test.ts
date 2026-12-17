import { buildSeedSql } from "@nylon-impossible/shared/seed-account";
import {
  type SweepList,
  sweepMoveAt,
  sweepMoveText,
} from "@nylon-impossible/shared/sweep-move";
import { describe, expect, it } from "vitest";

// The API's list-id pattern (src/api/src/lib/list-id.ts); seeded rows have to
// pass it or every write that names a list is rejected.
const LIST_ID =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})$/i;

const seed = (idPrefix?: string) =>
  buildSeedSql({
    userId: "user_1",
    email: "a@example.com",
    timeZone: "UTC",
    now: new Date("2026-11-18T12:00:00Z"),
    idPrefix,
  });

describe("buildSeedSql ids", () => {
  it("makes every row id a valid UUID", () => {
    const ids = [...seed("smoke-727-").matchAll(/VALUES \('([^']+)'/g)].map(
      (m) => m[1],
    );
    const rows = ids.filter((i) => i !== "user_1");
    expect(rows.length).toBeGreaterThan(10);
    for (const id of rows) expect(id).toMatch(LIST_ID);
  });

  it("is deterministic and differs per prefix", () => {
    expect(seed("a-")).toBe(seed("a-"));
    expect(seed("a-")).not.toBe(seed("b-"));
  });

  it("clears old rows by exact id", () => {
    expect(seed()).not.toContain("LIKE");
    expect(seed()).toMatch(/DELETE FROM lists WHERE id IN \('/);
  });
});

describe("buildSeedSql's sweep items", () => {
  const timeZone = "America/Los_Angeles";
  /** What the seeded row's meta line says about the sweep, at `now`. */
  const moveText = (title: string, list: SweepList, now: Date) => {
    const sql = buildSeedSql({
      userId: "u",
      email: "a@example.com",
      timeZone,
      now,
    });
    const row = sql.match(
      new RegExp(`list_entered_at[^\\n]*?, (\\d+), '${title}'`),
    );
    if (!row) throw new Error(`No row for ${title}`);
    const moveAt = sweepMoveAt(list, new Date(Number(row[1]) * 1000), timeZone);
    return sweepMoveText(list, moveAt, now, timeZone);
  };

  // So the shots show each window, whenever they're taken.
  it.each([
    ["morning", "2026-12-17T16:00:00Z"],
    ["late evening", "2026-12-18T07:30:00Z"],
  ])(
    "shows Moves tonight and Moves tomorrow in This week, in the %s",
    (_, at) => {
      const now = new Date(at);
      expect(moveText("Book dentist appointment", "thisWeek", now)).toBe(
        "Moves tonight",
      );
      expect(moveText("Renew passport", "thisWeek", now)).toBe(
        "Moves tomorrow",
      );
    },
  );

  it("shows Today's item from noon", () => {
    expect(
      moveText(
        "Call Mum about Sunday lunch",
        "today",
        new Date("2026-12-18T04:00:00Z"),
      ),
    ).toBe("Moves in under 6 hours");
  });
});
