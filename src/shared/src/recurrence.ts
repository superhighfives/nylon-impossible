import { dayKeyIn, daysBetweenKeys, dueDayKey, toDueDay } from "./due-date";
import type { Recurrence, RecurrenceFrequency } from "./schema";

const DAY_MS = 86_400_000;

/**
 * A repeat's label, in the apps' words (PRINCIPLES.md, the Repeat choices).
 * Shared so the web and the Gmail card read one table. The iPhone's copy,
 * Utils/TodoMeta.swift, is tested against repeat-label-fixtures.json, as this
 * one is: change them together.
 */
const REPEAT_LABELS: Record<RecurrenceFrequency, string> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  yearly: "Yearly",
};

export function repeatLabel(recurrence: Recurrence): string {
  return REPEAT_LABELS[recurrence.frequency];
}

/**
 * Compute the next due date for a repeating todo: the first occurrence of the
 * recurrence rule on a calendar day after today, where "today" is `now` in
 * the user's `timeZone`. Missed occurrences are not stored or surfaced — a
 * daily todo left unchecked for a week jumps straight to tomorrow's date
 * rather than producing a backlog of seven overdue rows.
 *
 * Occurrences are counted from `from`, not stepped from each other, so a
 * monthly or yearly repeat stays on its day (`repeatDay`): a repeat on the
 * 31st is due Feb 28, then Mar 31, not Mar 28.
 *
 * Compares calendar days, not instants: due dates are stored as UTC midnight,
 * so comparing instants made a Pacific user who completed a daily repeat in
 * the evening (after tomorrow's UTC midnight had passed) skip a day.
 *
 * The Swift port lives at src/ios/Nylon Impossible/Nylon Impossible/Utils/Recurrence.swift
 * and must produce the same result for the same inputs (covered by parity
 * fixtures shared between the two test suites).
 */
export function nextDueDate(
  recurrence: Recurrence,
  from: Date,
  now: Date,
  timeZone = "UTC",
): Date {
  const today = dayKeyIn(now, timeZone);
  let k = 1;
  let next = occurrence(recurrence, from, k);
  while (dueDayKey(next) <= today) {
    k += 1;
    next = occurrence(recurrence, from, k);
  }
  return next;
}

/**
 * The day of the month a monthly or yearly repeat falls on: its stored `day`,
 * or, for a repeat stored without one, its due date's day.
 */
export function repeatDay(recurrence: Recurrence, dueDate: Date): number {
  return recurrence.day ?? toDueDay(dueDate).getUTCDate();
}

/**
 * The repeat to store beside `dueDate`. Daily and weekly repeats have no day.
 * A monthly or yearly one keeps the day it has (or `previous` had) while
 * `dueDate` is on that day's schedule, so a Feb 28 written for a repeat on
 * the 31st keeps the 31st; any other due date records its own day. Every
 * server write of a repeat or a due date goes through this, so a repeat
 * stored without a day gets one the next time it's written. Mirrored in
 * Swift as `RecurrenceHelper.withRepeatDay`.
 */
export function withRepeatDay(
  recurrence: Recurrence,
  dueDate: Date | null,
  previous?: Recurrence | null,
): Recurrence {
  const { frequency } = recurrence;
  if (frequency === "daily" || frequency === "weekly") return { frequency };
  const kept = recurrence.day ?? previous?.day;
  if (!dueDate) return kept ? { frequency, day: kept } : { frequency };
  const due = toDueDay(dueDate);
  const length = daysInMonth(due.getUTCFullYear(), due.getUTCMonth());
  const onSchedule =
    kept !== undefined && Math.min(kept, length) === due.getUTCDate();
  return { frequency, day: onSchedule ? kept : due.getUTCDate() };
}

/** Which built-in time-bucket list a due date's distance from `now` maps to. */
export type ListPlacement = "today" | "thisWeek" | "someday";

/**
 * Placement heuristic for a recurring todo's new occurrence: due today or
 * tomorrow → Today; due within the next 7 days → This week; further out →
 * Someday. Applied once when a new occurrence is created (initial creation
 * of any recurring todo, or a repeat's dueDate advancing on completion) — the
 * occurrence ages normally afterward like any manually-placed todo. Never
 * used to move a todo based on an *existing*, unchanged due date reaching
 * that point in time (reaching a due date never auto-promotes a todo).
 *
 * Mirrored in the Swift port at
 * src/ios/Nylon Impossible/Nylon Impossible/Utils/Recurrence.swift.
 */
export function placementForDueDate(
  dueDate: Date,
  now: Date,
  timeZone = "UTC",
): ListPlacement {
  const daysUntilDue = daysBetweenKeys(
    dayKeyIn(now, timeZone),
    dueDayKey(dueDate),
  );
  if (daysUntilDue <= 1) return "today";
  if (daysUntilDue <= 7) return "thisWeek";
  return "someday";
}

/**
 * Step a recurrence one occurrence backward from `from`, on the repeat's day:
 * Feb 28 for a repeat on the 31st steps back to Jan 31. The iPhone's undo of
 * a repeat completed today uses it only when it has no saved due date to put
 * back (the repeat was checked on another device). Mirrored in the Swift port.
 */
export function previousDueDate(recurrence: Recurrence, from: Date): Date {
  return occurrence(recurrence, from, -1);
}

/** The k-th occurrence after `from` (before it, for negative k). */
function occurrence(recurrence: Recurrence, from: Date, k: number): Date {
  switch (recurrence.frequency) {
    case "daily":
      return new Date(from.getTime() + k * DAY_MS);
    case "weekly":
      return new Date(from.getTime() + 7 * k * DAY_MS);
    case "monthly":
      return addMonths(from, k, repeatDay(recurrence, from));
    case "yearly":
      return addMonths(from, 12 * k, repeatDay(recurrence, from));
  }
}

// Adds `months` calendar months on day-of-month `day`, clamped to the target
// month's length: day 31 lands on Feb 28 (or 29), Apr 30, and Mar 31 again,
// as calendar apps do. The time of day is kept.
function addMonths(from: Date, months: number, day: number): Date {
  const targetMonth = from.getUTCMonth() + months;
  const targetYear = from.getUTCFullYear() + Math.floor(targetMonth / 12);
  const normalizedMonth = ((targetMonth % 12) + 12) % 12;
  const midnight = Date.UTC(
    from.getUTCFullYear(),
    from.getUTCMonth(),
    from.getUTCDate(),
  );
  return new Date(
    Date.UTC(
      targetYear,
      normalizedMonth,
      Math.min(day, daysInMonth(targetYear, normalizedMonth)),
    ) +
      (from.getTime() - midnight),
  );
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}
