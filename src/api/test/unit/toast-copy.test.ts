import { addedToast, dueLabel } from "@nylon-impossible/shared";
import { describe, expect, it } from "vitest";

// Mirrored in the Apple app's ToastCopyTests.
describe("addedToast", () => {
  it("names the list for one todo", () => {
    expect(addedToast(1, "someday")).toBe("Added to someday");
    expect(addedToast(1, "Groceries")).toBe("Added to Groceries");
  });

  it("counts several todos", () => {
    expect(addedToast(3, "someday")).toBe("3 todos added to someday");
  });

  it("adds the due day, lowercase where it's a relative day", () => {
    // A Monday in UTC.
    const now = new Date("2026-10-19T09:00:00Z");
    const due = (day: string) => dueLabel(day, now, "UTC").text;
    expect(addedToast(1, "today", due("2026-10-19"))).toBe(
      "Added to today · due today",
    );
    expect(addedToast(1, "today", due("2026-10-20"))).toBe(
      "Added to today · due tomorrow",
    );
    expect(addedToast(1, "this week", due("2026-10-23"))).toBe(
      "Added to this week · due Fri",
    );
    expect(addedToast(2, "someday", due("2026-12-03"))).toBe(
      "2 todos added to someday · due Dec 3",
    );
  });

  it("adds the year to a due day in another year", () => {
    // A Friday in Los Angeles, as in the web's dueChipText case.
    const now = new Date("2026-12-04T20:00:00Z");
    const due = dueLabel("2027-01-05", now, "America/Los_Angeles").text;
    expect(addedToast(1, "someday", due)).toBe(
      "Added to someday · due Jan 5, 2027",
    );
  });

  it("leaves the suffix off with no due day", () => {
    expect(addedToast(1, "today", null)).toBe("Added to today");
  });
});
