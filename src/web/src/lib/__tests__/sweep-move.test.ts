import {
  type SweepList,
  sweepMoveAt,
  sweepMoveSteps,
  sweepMoveText,
} from "@nylon-impossible/shared/sweep-move";
import fixtures from "@nylon-impossible/shared/sweep-move-fixtures.json";
import { describe, expect, it } from "vitest";

// The same file SweepMoveTests.swift reads, so the web and the iPhone say
// the same thing about the same todo. The API's list-sweep test runs the
// sweep at each `moveAt`.
describe("sweep move", () => {
  it.each(fixtures.cases)("$name", (fixture) => {
    const list = fixture.list as SweepList | null;
    const moveAt = sweepMoveAt(list, fixture.enteredAt, fixture.timeZone);
    expect(moveAt?.toISOString() ?? null).toBe(fixture.moveAt);
    expect(
      sweepMoveSteps(list, moveAt, fixture.timeZone).map((d) =>
        d.toISOString(),
      ),
    ).toEqual(fixture.steps);
    for (const { now, text } of fixture.texts) {
      expect(
        sweepMoveText(list, moveAt, new Date(now), fixture.timeZone),
        now,
      ).toBe(text);
    }
  });

  it("doesn't move a todo with an unreadable entry time", () => {
    expect(sweepMoveAt("today", "not a date", "UTC")).toBeNull();
  });
});
