import { describe, expect, it } from "vitest";
import { isSweepHour } from "@nylon-impossible/shared/sweep-hour";
import { localMidnight } from "../../src/lib/list-sweep";

describe("isSweepHour", () => {
  it("sweeps at 01:00 on a day whose midnight is skipped", () => {
    // Havana, Mar 8 2026: 23:59 becomes 01:00 (05:00 UTC).
    expect(isSweepHour("America/Havana", new Date("2026-03-08T05:00:00Z"))).toBe(true);
  });

  it("sweeps once on a day whose midnight repeats", () => {
    // Azores, Oct 25 2026: 01:00 goes back to 00:00, so 00:00 comes at 00:00
    // and 01:00 UTC.
    expect(isSweepHour("Atlantic/Azores", new Date("2026-10-25T00:00:00Z"))).toBe(true);
    expect(isSweepHour("Atlantic/Azores", new Date("2026-10-25T01:00:00Z"))).toBe(false);
  });

  it("is true at UTC midnight in UTC", () => {
    expect(isSweepHour("UTC", new Date("2026-06-15T00:30:00Z"))).toBe(
      true,
    );
  });

  it("is false an hour after UTC midnight in UTC", () => {
    expect(isSweepHour("UTC", new Date("2026-06-15T01:30:00Z"))).toBe(
      false,
    );
  });

  it("is true when it's local midnight in a positive-offset timezone, even though it isn't UTC midnight", () => {
    // Tokyo is UTC+9, so 15:30 UTC is 00:30 the next day in Tokyo.
    expect(
      isSweepHour("Asia/Tokyo", new Date("2026-06-15T15:30:00Z")),
    ).toBe(true);
    expect(
      isSweepHour("Asia/Tokyo", new Date("2026-06-15T14:30:00Z")),
    ).toBe(false);
  });

  it("is true when it's local midnight in a negative-offset timezone", () => {
    // Los Angeles is UTC-7 in June (PDT), so 07:30 UTC is 00:30 in LA.
    expect(
      isSweepHour(
        "America/Los_Angeles",
        new Date("2026-06-15T07:30:00Z"),
      ),
    ).toBe(true);
    expect(
      isSweepHour(
        "America/Los_Angeles",
        new Date("2026-06-15T06:30:00Z"),
      ),
    ).toBe(false);
  });

  it("never sweeps on an invalid/unknown IANA identifier rather than guessing", () => {
    expect(
      isSweepHour(
        "Not/A_Real_Timezone",
        new Date("2026-06-15T00:30:00Z"),
      ),
    ).toBe(false);
    expect(isSweepHour("", new Date("2026-06-15T00:30:00Z"))).toBe(
      false,
    );
  });
});

describe("localMidnight", () => {
  it("drops the minutes and seconds past local midnight", () => {
    expect(
      localMidnight("UTC", new Date("2026-06-15T00:15:42.500Z")).toISOString(),
    ).toBe("2026-06-15T00:00:00.000Z");
  });

  it("finds midnight in a half-hour-offset timezone", () => {
    // 19:00 UTC = 00:30 in Kolkata (UTC+5:30); midnight there was 18:30 UTC.
    expect(
      localMidnight(
        "Asia/Kolkata",
        new Date("2026-06-15T19:00:00Z"),
      ).toISOString(),
    ).toBe("2026-06-15T18:30:00.000Z");
  });
});
