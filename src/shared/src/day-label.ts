import { dayKeyIn, daysBetweenKeys } from "./due-date";

/**
 * A past day's label, for Done's day headers and the detail footer:
 * "Today", "Yesterday", the weekday for 2 to 6 days ago ("Wednesday"), then
 * "Oct 12", with the year when it isn't this year's ("Oct 12, 2025"). Days
 * are counted in the user's `timeZone`.
 *
 * The iPhone's copy, `DayLabel.text` in Utils/TodoMeta.swift, is tested
 * against day-label-fixtures.json, as this one is: change them together.
 */
export function dayLabel(at: Date, now: Date, timeZone: string): string {
  const key = dayKeyIn(at, timeZone);
  const today = dayKeyIn(now, timeZone);
  const days = daysBetweenKeys(key, today);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days > 1 && days < 7) {
    return at.toLocaleDateString("en-US", { weekday: "long", timeZone });
  }
  const sameYear = key.slice(0, 4) === today.slice(0, 4);
  return at.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone,
  });
}

/** `dayLabel` inside a sentence: "Created today", "Created Oct 12". */
export function dayLabelInSentence(
  at: Date,
  now: Date,
  timeZone: string,
): string {
  const label = dayLabel(at, now, timeZone);
  return label === "Today" || label === "Yesterday"
    ? label.toLowerCase()
    : label;
}
