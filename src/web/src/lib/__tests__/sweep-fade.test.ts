import { sweepFade } from "@nylon-impossible/shared/sweep-fade";
import fixtures from "@nylon-impossible/shared/sweep-fade-fixtures.json";
import { describe, expect, it } from "vitest";

const now = new Date("2026-12-10T21:00:00.000Z");
const hoursAgo = (hours: number) =>
  new Date(now.getTime() - hours * 3_600_000).toISOString();

// The same file SweepFadeTests.swift reads, so the web and the iPhone fade
// a todo the same amount.
describe("sweepFade", () => {
  it.each(fixtures.cases)("$name", ({ hours, fade }) => {
    expect(sweepFade(hoursAgo(hours), now)).toBeCloseTo(fade, 9);
  });

  it("doesn't fade a todo with no entry time or an unreadable one", () => {
    expect(sweepFade(null, now)).toBe(0);
    expect(sweepFade(undefined, now)).toBe(0);
    expect(sweepFade("not a date", now)).toBe(0);
  });
});
