/**
 * This oracle owns a repeating todo's schedule: the due date
 * `nextDueDate(recurrence, due, now, timeZone)` moves it to when it's
 * completed, the date `previousDueDate(recurrence, due)` steps it back to when
 * the iPhone undoes a completion it has no saved date for, and the list
 * `placementForDueDate(due, now, timeZone)` puts the new occurrence in. It owns
 * those three functions in `src/recurrence.ts`, the day `withRepeatDay` stores
 * beside a due date, and the word `repeatLabel` shows for a repeat.
 *
 * ```ts
 * nextDueDate({ frequency: "daily" }, dec1, dec5, zone)                  // → Dec 6: missed days are skipped, not queued
 * nextDueDate({ frequency: "monthly", day: 31 }, feb28, mar1, zone)      // → Mar 31: the repeat's day, clamped to each month
 * nextDueDate({ frequency: "monthly" }, jan31, mar15, zone)              // → Mar 31, not Mar 28
 * previousDueDate({ frequency: "monthly", day: 31 }, feb28)              // → Jan 31
 * placementForDueDate(inSixDays, now, zone)                              // → "thisWeek"
 * ```
 *
 * A monthly repeat on the 31st, completed late in March after a missed
 * February, is next due Mar 31: stepping one month at a time from the
 * clamped Feb 28 would say Mar 28, and every month after that would stay on
 * the 28th.
 *
 * Two parts decide every date. The schedule is the repeat's occurrences:
 * every day, every seven days, or every month or twelve months on the
 * repeat's day, clamped to the month's length, at the due date's time of day.
 * The repeat's day is `recurrence.day`, or the due date's own day when the
 * repeat has none. Today is the calendar day `now` falls on in the zone, and
 * a due date's day is its nearest UTC midnight (due-date.ts).
 *
 * For every repeat, due date on its schedule, moment and zone, the next due
 * date is the first occurrence after the due date whose day is after today:
 * a week of missed daily occurrences jumps straight to tomorrow
 * (recurrence.ts, nextDueDate; recurrence-test-fixtures.ts). Monthly and
 * yearly occurrences fall on the repeat's day, or the month's last day when
 * it is shorter (decision by Charlie Gleason, GitHub superhighfives,
 * 2026-12-07: keep the original day, as calendar apps do). For every repeat
 * and due date on its schedule, the previous due date is the occurrence just
 * before it (recurrence.ts, previousDueDate; same decision). For every due
 * day, moment and zone, a new occurrence due today, tomorrow or earlier goes
 * to Today, one due in 2 to 7 days to This week, and any later one to
 * Someday (recurrence.ts, placementForDueDate).
 *
 * The model builds the schedule from the calendar with `Date.UTC` and its own
 * month lengths, and finds today with `Intl.DateTimeFormat#formatToParts`.
 * The histories choose a frequency, a repeat's day from 1 to 31 (stored or
 * not), a due date on that schedule from 2024 to 2031 with a time of day up
 * to 11:00 UTC, and a moment from five days before it to 800 days after, in
 * zones from UTC−11 to UTC+14. Constructed histories reach a day-31 repeat
 * across February, a missed month-end, a leap day, an on-time completion, a
 * completion before the due day, and each placement edge.
 *
 * Limits: due dates are on their repeat's schedule; one that is not (a
 * day-31 repeat due on the 15th) is the writer's to correct, by the day rule.
 * Times of day after 11:00 UTC are not generated: a due date's day is its
 * nearest UTC midnight, and due dates are stored as midnights.
 */
import fc from "fast-check";
import {
  differs,
  type Observation,
  oracleProperty,
  pass,
  type Verdict,
  violation,
} from "@tanstack/oracles";
import {
  nextDueDate,
  placementForDueDate,
  previousDueDate,
  repeatLabel,
  withRepeatDay,
} from "../src/recurrence";
import type { Recurrence, RecurrenceFrequency } from "../src/schema";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const FREQUENCIES: RecurrenceFrequency[] = ["daily", "weekly", "monthly", "yearly"];
const ZONES = [
  "UTC",
  "America/Los_Angeles",
  "Pacific/Auckland",
  "Pacific/Kiritimati",
  "Pacific/Pago_Pago",
  "Asia/Kolkata",
] as const;

// ---------------------------------------------------------------- calendar

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const monthLength = (y: number, m: number) => (m === 1 && isLeap(y) ? 29 : MONTH_DAYS[m] ?? 31);

/** Today's calendar day in `zone`, as a UTC midnight. */
function todayIn(now: number, zone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(new Date(now));
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(part("year"), part("month") - 1, part("day"));
}

/** A due date's day: its nearest UTC midnight. */
const dayOf = (t: number) => Math.round(t / DAY_MS) * DAY_MS;

// ---------------------------------------------------------------- histories

interface History {
  frequency: RecurrenceFrequency;
  /** The repeat's day of the month (monthly and yearly). */
  day: number;
  /** Whether the repeat stores its day, or leaves the due date's day to stand in. */
  stored: boolean;
  /** The due date's month: years since 2024 times twelve, plus the month. */
  monthIndex: number;
  /** For daily and weekly repeats, the due date's day of the month. */
  plainDay: number;
  hour: number;
  /** Hours from the due date's midnight to `now`. */
  nowAfter: number;
  zone: string;
}

const historyArb: fc.Arbitrary<History> = fc.record({
  frequency: fc.constantFrom(...FREQUENCIES),
  day: fc.oneof(
    { weight: 2, arbitrary: fc.integer({ min: 28, max: 31 }) },
    { weight: 1, arbitrary: fc.integer({ min: 1, max: 31 }) },
  ),
  stored: fc.boolean(),
  monthIndex: fc.integer({ min: 0, max: 8 * 12 - 1 }),
  plainDay: fc.integer({ min: 1, max: 28 }),
  hour: fc.integer({ min: 0, max: 11 }),
  nowAfter: fc.oneof(
    { weight: 3, arbitrary: fc.integer({ min: -5 * 24, max: 70 * 24 }) },
    { weight: 1, arbitrary: fc.integer({ min: -5 * 24, max: 800 * 24 }) },
  ),
  zone: fc.constantFrom(...ZONES),
});

interface Plan {
  history: History;
  recurrence: Recurrence;
  /** The repeat's day the schedule uses. */
  day: number;
  due: number;
  now: number;
}

const monthly = (f: RecurrenceFrequency) => f === "monthly" || f === "yearly";

function resolve(history: History): Plan {
  const year = 2024 + Math.floor(history.monthIndex / 12);
  const month = history.monthIndex % 12;
  const dayOfMonth = monthly(history.frequency)
    ? Math.min(history.day, monthLength(year, month))
    : history.plainDay;
  const due = Date.UTC(year, month, dayOfMonth) + history.hour * HOUR_MS;
  // Without a stored day, the due date's own day is the repeat's day.
  const stored = monthly(history.frequency) && history.stored;
  const recurrence: Recurrence = stored
    ? { frequency: history.frequency, day: history.day }
    : { frequency: history.frequency };
  return {
    history,
    recurrence,
    day: stored ? history.day : dayOfMonth,
    due,
    now: Date.UTC(year, month, dayOfMonth) + history.nowAfter * HOUR_MS,
  };
}

// ---------------------------------------------------------------- model

/** The k-th occurrence after (k > 0) or before (k < 0) the due date on its schedule. */
function occurrence(plan: Plan, k: number): number {
  const { frequency } = plan.history;
  if (frequency === "daily") return plan.due + k * DAY_MS;
  if (frequency === "weekly") return plan.due + 7 * k * DAY_MS;
  const start = new Date(plan.due);
  const months = start.getUTCMonth() + k * (frequency === "monthly" ? 1 : 12);
  const year = start.getUTCFullYear() + Math.floor(months / 12);
  const month = ((months % 12) + 12) % 12;
  const time = plan.due - Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  return Date.UTC(year, month, Math.min(plan.day, monthLength(year, month))) + time;
}

interface Expected {
  next: string;
  previous: string;
}

function model(plan: Plan): Expected {
  const today = todayIn(plan.now, plan.history.zone);
  let k = 1;
  while (dayOf(occurrence(plan, k)) <= today) k++;
  return {
    next: new Date(occurrence(plan, k)).toISOString(),
    previous: new Date(occurrence(plan, -1)).toISOString(),
  };
}

// ---------------------------------------------------------------- driver

function driver(plan: Plan, observe: (checkpoint: string, value: unknown) => void) {
  try {
    observe(
      "next",
      nextDueDate(plan.recurrence, new Date(plan.due), new Date(plan.now), plan.history.zone).toISOString(),
    );
    observe("previous", previousDueDate(plan.recurrence, new Date(plan.due)).toISOString());
  } catch (error) {
    observe("error", String(error));
  }
}

const value = (trace: ReadonlyArray<Observation>, checkpoint: string) =>
  trace.find((o) => o.checkpoint === checkpoint)?.value;

function crashed(trace: ReadonlyArray<Observation>, law: string): Verdict | undefined {
  const error = value(trace, "error");
  return error === undefined ? undefined : violation("error", `threw: ${String(error)}`, law);
}

const shiftDays = (trace: ReadonlyArray<Observation>, checkpoint: string, days: number) =>
  trace.map((o) =>
    o.checkpoint === checkpoint
      ? { ...o, value: new Date(Date.parse(String(o.value)) + days * DAY_MS).toISOString() }
      : o,
  );

// ---------------------------------------------------------------- reach

const STATES = [
  "a month-end day across a short month",
  "occurrences skipped",
  "completed on time",
  "completed before the due day",
  "a leap day",
  "the repeat stores its day",
] as const;

function reached(plan: Plan): string[] {
  const states: string[] = [];
  const today = todayIn(plan.now, plan.history.zone);
  const { frequency } = plan.history;
  const clamped = (t: number) => new Date(t).getUTCDate() !== plan.day;
  if (monthly(frequency) && (clamped(plan.due) || clamped(occurrence(plan, 1))))
    states.push("a month-end day across a short month");
  if (dayOf(occurrence(plan, 1)) <= today) states.push("occurrences skipped");
  if (dayOf(plan.due) === today) states.push("completed on time");
  if (dayOf(plan.due) > today) states.push("completed before the due day");
  const due = new Date(plan.due);
  if (due.getUTCMonth() === 1 && due.getUTCDate() === 29) states.push("a leap day");
  if (plan.recurrence.day !== undefined) states.push("the repeat stores its day");
  return states;
}

const constructed = [
  {
    name: "day 31 due Feb 28, completed Mar 1",
    enters: ["a month-end day across a short month", "the repeat stores its day"],
    build: (b: History): History => ({
      ...b,
      frequency: "monthly",
      day: 31,
      stored: true,
      monthIndex: 2 * 12 + 1,
      hour: 0,
      nowAfter: 24 + 12,
      zone: "UTC",
    }),
  },
  {
    name: "Jan 31, February missed, completed Mar 15",
    enters: ["occurrences skipped"],
    build: (b: History): History => ({
      ...b,
      frequency: "monthly",
      day: 31,
      stored: false,
      monthIndex: 2 * 12,
      hour: 0,
      nowAfter: (28 + 15) * 24 + 12,
      zone: "UTC",
    }),
  },
  {
    name: "a daily repeat completed on its day",
    enters: ["completed on time"],
    build: (b: History): History => ({ ...b, frequency: "daily", nowAfter: 15, zone: "UTC", hour: 9 }),
  },
  {
    name: "a weekly repeat completed two days early",
    enters: ["completed before the due day"],
    build: (b: History): History => ({ ...b, frequency: "weekly", nowAfter: -2 * 24 + 6, zone: "UTC" }),
  },
  {
    name: "yearly from Feb 29, 2028",
    enters: ["a leap day", "the repeat stores its day"],
    build: (b: History): History => ({
      ...b,
      frequency: "yearly",
      day: 29,
      stored: true,
      monthIndex: 4 * 12 + 1,
      hour: 0,
      nowAfter: 12,
      zone: "UTC",
    }),
  },
];

const histories = {
  arbitrary: historyArb,
  states: STATES,
  runs: 100,
  fixedSeeds: [20261207],
  constructed,
};

// ---------------------------------------------------------------- laws

const NEXT = "the next due date";
oracleProperty({
  id: "recurrence/the-next-due-date",
  law: {
    statement:
      "For every repeat, due date on its schedule, moment and zone, nextDueDate is the first occurrence after the due date whose day is after today in that zone; monthly and yearly occurrences fall on the repeat's day (its stored day, or else the due date's day), clamped to the month's length, at the due date's time of day.",
    authority:
      "src/recurrence.ts nextDueDate (\"the first occurrence of the recurrence rule on a calendar day after today\", \"Missed occurrences are not stored or surfaced\"); src/recurrence-test-fixtures.ts. Decision by Charlie Gleason (GitHub superhighfives), 2026-12-07: monthly and yearly repeats keep their original day, clamped per month.",
    limits: "Due dates from 2024 to 2031 with a time of day to 11:00 UTC; moments up to 800 days later.",
  },
  owns: ["src/recurrence.ts#nextDueDate", "src/recurrence.ts#previousDueDate", "src/recurrence.ts#placementForDueDate"],
  histories,
  resolve,
  model: (plan) => model(plan),
  reached: (plan) => reached(plan),
  driver,
  check: (_plan, trace, expected) =>
    crashed(trace, NEXT) ?? differs("next", NEXT, value(trace, "next"), expected.next, "the next due date differs") ?? pass,
  calibrations: [
    {
      name: "a daily repeat moved two days on",
      law: NEXT,
      history: { constructed: "a daily repeat completed on its day" },
      corrupt: (trace) => shiftDays(trace, "next", 1),
    },
  ],
});

const PREVIOUS = "the previous due date";
oracleProperty({
  id: "recurrence/the-previous-due-date",
  law: {
    statement:
      "For every repeat and due date on its schedule, previousDueDate is the occurrence just before the due date: a day, seven days, or one or twelve months earlier on the repeat's day, clamped to the month's length, at the same time of day.",
    authority:
      "src/recurrence.ts previousDueDate (\"Step a recurrence one occurrence backward\"). Decision by Charlie Gleason (GitHub superhighfives), 2026-12-07: the iPhone's fallback undo when it has no saved date, on the repeat's day.",
    limits: "As for the next due date.",
  },
  owns: ["src/recurrence.ts#nextDueDate", "src/recurrence.ts#previousDueDate", "src/recurrence.ts#placementForDueDate"],
  histories,
  resolve,
  model: (plan) => model(plan),
  reached: (plan) => reached(plan),
  driver,
  check: (_plan, trace, expected) =>
    crashed(trace, PREVIOUS) ??
    differs("previous", PREVIOUS, value(trace, "previous"), expected.previous, "the previous due date differs") ??
    pass,
  calibrations: [
    {
      name: "a leap day stepped back to Feb 28",
      law: PREVIOUS,
      history: { constructed: "yearly from Feb 29, 2028" },
      corrupt: (trace) => shiftDays(trace, "previous", -1),
    },
  ],
});

// ---------------------------------------------------------------- placement

interface PlacementHistory {
  now: number;
  zone: string;
  /** Calendar days from today in the zone to the due day. */
  daysOut: number;
}

const placementArb: fc.Arbitrary<PlacementHistory> = fc.record({
  now: fc.integer({ min: Date.UTC(2024, 0, 1), max: Date.UTC(2031, 11, 31) }),
  zone: fc.constantFrom(...ZONES),
  daysOut: fc.integer({ min: -10, max: 30 }),
});

const placementOf = (daysOut: number) => (daysOut <= 1 ? "today" : daysOut <= 7 ? "thisWeek" : "someday");

const PLACE = "where a new occurrence goes";
oracleProperty({
  id: "recurrence/where-a-new-occurrence-goes",
  law: {
    statement:
      "For every due day, moment and zone, a new occurrence due today, tomorrow or earlier goes to Today, one due 2 to 7 days after today goes to This week, and a later one goes to Someday.",
    authority:
      "src/recurrence.ts placementForDueDate (\"due today or tomorrow → Today; due within the next 7 days → This week; further out → Someday\").",
    limits: "Due days from ten days before today to thirty after.",
  },
  owns: ["src/recurrence.ts#nextDueDate", "src/recurrence.ts#previousDueDate", "src/recurrence.ts#placementForDueDate"],
  histories: {
    arbitrary: placementArb,
    states: ["tomorrow", "seven days out", "eight days out"],
    runs: 100,
    fixedSeeds: [20261207],
    constructed: [
      { name: "due tomorrow", enters: ["tomorrow"], build: (b: PlacementHistory): PlacementHistory => ({ ...b, daysOut: 1 }) },
      { name: "due in seven days", enters: ["seven days out"], build: (b: PlacementHistory): PlacementHistory => ({ ...b, daysOut: 7 }) },
      { name: "due in eight days", enters: ["eight days out"], build: (b: PlacementHistory): PlacementHistory => ({ ...b, daysOut: 8 }) },
    ],
  },
  model: (h) => placementOf(h.daysOut),
  reached: (h) =>
    h.daysOut === 1 ? ["tomorrow"] : h.daysOut === 7 ? ["seven days out"] : h.daysOut === 8 ? ["eight days out"] : [],
  driver: (h, observe) => {
    const due = new Date(todayIn(h.now, h.zone) + h.daysOut * DAY_MS);
    try {
      observe("placement", placementForDueDate(due, new Date(h.now), h.zone));
    } catch (error) {
      observe("error", String(error));
    }
  },
  check: (_h, trace, expected) =>
    crashed(trace, PLACE) ??
    differs("placement", PLACE, value(trace, "placement"), expected, "the list differs") ??
    pass,
  calibrations: [
    {
      name: "eight days out in This week",
      law: PLACE,
      history: { constructed: "due in eight days" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "placement" ? { ...o, value: "thisWeek" } : o)),
    },
  ],
});

// ---------------------------------------------------------------- the day a write records

interface WriteHistory {
  frequency: RecurrenceFrequency;
  /** The day the incoming repeat carries, if any. */
  incoming: number | null;
  /** The day the todo's stored repeat had, if any. */
  previous: number | null;
  /** The due date written beside it: years since 2024 times twelve plus the month, and its day. */
  monthIndex: number;
  dueDay: number;
  hasDue: boolean;
}

const writeArb: fc.Arbitrary<WriteHistory> = fc.record({
  frequency: fc.constantFrom(...FREQUENCIES),
  incoming: fc.option(fc.integer({ min: 1, max: 31 }), { nil: null }),
  previous: fc.option(fc.integer({ min: 1, max: 31 }), { nil: null }),
  monthIndex: fc.integer({ min: 0, max: 8 * 12 - 1 }),
  dueDay: fc.integer({ min: 1, max: 31 }),
  hasDue: fc.boolean(),
});

interface WritePlan {
  history: WriteHistory;
  recurrence: Recurrence;
  previous: Recurrence | null;
  due: Date | null;
}

function resolveWrite(history: WriteHistory): WritePlan {
  const year = 2024 + Math.floor(history.monthIndex / 12);
  const month = history.monthIndex % 12;
  const day = Math.min(history.dueDay, monthLength(year, month));
  return {
    history,
    recurrence:
      history.incoming === null
        ? { frequency: history.frequency }
        : { frequency: history.frequency, day: history.incoming },
    previous: history.previous === null ? null : { frequency: history.frequency, day: history.previous },
    due: history.hasDue ? new Date(Date.UTC(year, month, day)) : null,
  };
}

/** The approved day rule, read off the plan: which day the stored repeat ends up with. */
function writeModel(plan: WritePlan): Recurrence {
  const { frequency, incoming, previous } = plan.history;
  if (!monthly(frequency)) return { frequency };
  // The day the repeat already has: the one it brings, or else the stored one.
  const has = incoming ?? previous;
  if (!plan.due) return has === null ? { frequency } : { frequency, day: has };
  const due = plan.due;
  const length = monthLength(due.getUTCFullYear(), due.getUTCMonth());
  // On that day's schedule, the due date keeps it; any other due date sets its own day.
  if (has !== null && Math.min(has, length) === due.getUTCDate()) return { frequency, day: has };
  return { frequency, day: due.getUTCDate() };
}

const WRITE = "the day a write records";
oracleProperty({
  id: "recurrence/the-day-a-write-records",
  law: {
    statement:
      "For every repeat written with a due date, withRepeatDay stores no day for a daily or weekly repeat; for a monthly or yearly one it keeps the day the repeat brings (or else the day it had) while the due date is on that day's schedule, clamped to the month, and otherwise stores the due date's day. Without a due date, the day it has is kept.",
    authority:
      "Decision by Charlie Gleason (GitHub superhighfives), 2026-12-07: setting a repeat records its due date's day; completing keeps it; a due date on the repeat's schedule keeps the stored day; any other due date records its own; a repeat without a day takes its due date's day when next written.",
    limits: "Due dates are canonical UTC midnights from 2024 to 2031.",
  },
  owns: ["src/recurrence.ts#withRepeatDay"],
  histories: {
    arbitrary: writeArb,
    states: ["a clamped due date keeps day 31", "a moved due date records its own day", "a repeat without a day takes one"],
    runs: 100,
    fixedSeeds: [20261207],
    constructed: [
      {
        name: "undo restores Feb 28 for a day-31 repeat",
        enters: ["a clamped due date keeps day 31"],
        build: (b: WriteHistory): WriteHistory => ({
          ...b,
          frequency: "monthly",
          incoming: null,
          previous: 31,
          monthIndex: 2 * 12 + 1,
          dueDay: 28,
          hasDue: true,
        }),
      },
      {
        name: "moved to the 15th",
        enters: ["a moved due date records its own day"],
        build: (b: WriteHistory): WriteHistory => ({
          ...b,
          frequency: "monthly",
          incoming: 31,
          previous: 31,
          monthIndex: 2 * 12 + 3,
          dueDay: 15,
          hasDue: true,
        }),
      },
      {
        name: "an old repeat on Jan 30",
        enters: ["a repeat without a day takes one"],
        build: (b: WriteHistory): WriteHistory => ({
          ...b,
          frequency: "yearly",
          incoming: null,
          previous: null,
          monthIndex: 2 * 12,
          dueDay: 30,
          hasDue: true,
        }),
      },
    ],
  },
  resolve: resolveWrite,
  model: (plan) => writeModel(plan),
  reached: (plan) => {
    const { frequency, incoming, previous } = plan.history;
    if (!monthly(frequency) || !plan.due) return [];
    const states: string[] = [];
    const has = incoming ?? previous;
    const day = plan.due.getUTCDate();
    if (has === 31 && day < 31 && Math.min(31, monthLength(plan.due.getUTCFullYear(), plan.due.getUTCMonth())) === day)
      states.push("a clamped due date keeps day 31");
    if (has !== null && Math.min(has, monthLength(plan.due.getUTCFullYear(), plan.due.getUTCMonth())) !== day)
      states.push("a moved due date records its own day");
    if (has === null) states.push("a repeat without a day takes one");
    return states;
  },
  driver: (plan, observe) => {
    try {
      observe("stored", { ...withRepeatDay(plan.recurrence, plan.due, plan.previous) });
    } catch (error) {
      observe("error", String(error));
    }
  },
  check: (_plan, trace, expected) =>
    crashed(trace, WRITE) ??
    differs("stored", WRITE, value(trace, "stored"), expected, "the stored repeat differs") ??
    pass,
  calibrations: [
    {
      name: "the clamped day stored as 28",
      law: WRITE,
      history: { constructed: "undo restores Feb 28 for a day-31 repeat" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "stored" ? { ...o, value: { frequency: "monthly", day: 28 } } : o)),
    },
  ],
});

// ---------------------------------------------------------------- a repeat's label

interface LabelHistory {
  frequency: RecurrenceFrequency;
  /** The repeat's stored day, which the label doesn't depend on. */
  day: number | null;
}

const labelArb: fc.Arbitrary<LabelHistory> = fc.record({
  frequency: fc.constantFrom(...FREQUENCIES),
  day: fc.option(fc.integer({ min: 1, max: 31 }), { nil: null }),
});

// PRINCIPLES.md, "Repeat is the same shape: Daily, Weekly, Monthly, Yearly".
const REPEAT_WORDS: Record<RecurrenceFrequency, string> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  yearly: "Yearly",
};

const LABEL = "a repeat's label";
oracleProperty({
  id: "recurrence/a-repeats-label",
  law: {
    statement:
      "For every repeat, repeatLabel gives PRINCIPLES.md's word for its frequency: Daily, Weekly, Monthly or Yearly, whatever day it's on.",
    authority:
      "PRINCIPLES.md, the Repeat choices (\"Repeat is the same shape: Daily, Weekly, Monthly, Yearly\"); the iPhone shows the same words (Utils/TodoMeta.swift, tested against repeat-label-fixtures.json). Approved by Charlie Gleason (GitHub superhighfives), 2026-12-09.",
    limits: "The four frequencies the schema has.",
  },
  owns: ["src/recurrence.ts#repeatLabel", "src/recurrence.ts#REPEAT_LABELS"],
  histories: {
    arbitrary: labelArb,
    states: FREQUENCIES,
    runs: 40,
    fixedSeeds: [20261209],
    constructed: FREQUENCIES.map((frequency) => ({
      name: `a ${frequency} repeat`,
      enters: [frequency],
      build: (b: LabelHistory): LabelHistory => ({ ...b, frequency }),
    })),
  },
  model: (h) => REPEAT_WORDS[h.frequency],
  reached: (h) => [h.frequency],
  driver: (h, observe) => {
    const recurrence: Recurrence = h.day === null ? { frequency: h.frequency } : { frequency: h.frequency, day: h.day };
    try {
      observe("label", repeatLabel(recurrence));
    } catch (error) {
      observe("error", String(error));
    }
  },
  check: (_h, trace, expected) =>
    crashed(trace, LABEL) ?? differs("label", LABEL, value(trace, "label"), expected, "the label differs") ?? pass,
  calibrations: [
    {
      name: "weekly called Every week",
      law: LABEL,
      history: { constructed: "a weekly repeat" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "label" ? { ...o, value: "Every week" } : o)),
    },
  ],
});
