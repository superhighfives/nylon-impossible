import { dayLabel } from "@nylon-impossible/shared/day-label";
import fixtures from "@nylon-impossible/shared/day-label-fixtures.json";
import { describe, expect, it } from "vitest";

// The same file TodoMetaTests.swift reads, so Done's day headers and the
// detail footer use the same words on the web and the iPhone.
describe("dayLabel", () => {
  it.each(fixtures.cases)("$name", ({ timeZone, now, at, label }) => {
    expect(dayLabel(new Date(at), new Date(now), timeZone)).toBe(label);
  });
});
