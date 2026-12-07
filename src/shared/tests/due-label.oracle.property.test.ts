/**
 * This oracle owns the due label on every todo row: the words
 * `dueLabel(dueDate, now, timeZone)` returns, its `overdue` flag, and the
 * calendar day `dueDayKey(dueDate)` reads from a stored due value. It owns
 * `src/due-date.ts#dueLabel` and `src/due-date.ts#dueDayKey`.
 *
 * ```ts
 * dueLabel(today, now, zone)          // → { text: "Today", overdue: false }
 * dueLabel(todayPlus(5), now, zone)   // → { text: "Tue", overdue: false }: a short weekday 2–6 days out
 * dueLabel(dec31, newYearsEve, zone)  // → "Today"; jan5 from Dec 20 → "Jan 5, 2027"
 * dueLabel(todayMinus(3), now, zone)  // → { text: "3 days overdue", overdue: true }
 * dueDayKey(storedDueValue)           // → its UTC calendar day, "2026-10-30"
 * ```
 *
 * From Dec 30, a todo due Jan 2 reads "Sat", not "Jan 2, 2027": the year
 * shows only on a date label, never on a weekday, however the year turns.
 *
 * Two parts decide every label. Today is the calendar day `now` falls on in
 * the zone. The distance is the number of calendar days from today to the
 * stored due day, which is the UTC calendar day of the stored value.
 *
 * For every due day, moment and zone, the label is "Today" at distance 0,
 * "Tomorrow" at 1, the short weekday ("Fri") from 2 to 6, the short month
 * and day ("Oct 30") from 7 on when the due day is in today's year, with the
 * year added ("Jan 5, 2027") when it is not, and "1 day overdue" or "N days
 * overdue" at a negative distance (due-date.ts, `dueLabel`; Swift
 * `DueLabel.text`). Overdue is true exactly when the distance is negative.
 * A label at distance 0 to 6 never shows a year (model.test.ts "never adds
 * a year to Today, Tomorrow or a weekday"). For every stored due value, as
 * a Date or an ISO string, its day is the UTC calendar day of the nearest
 * UTC midnight: a canonical midnight reads as itself, and a stray value up
 * to twelve hours either side of it, the earlier edge included, reads as
 * that day too (due-date.ts header; decision by Charlie Gleason, GitHub
 * superhighfives, 2026-12-06: state the range rounding can keep).
 *
 * The model finds today with `Intl.DateTimeFormat#formatToParts` (UTC for a
 * zone Intl rejects), and spells weekdays and months from its own tables.
 * The histories pick a moment from 2023 to 2032, a zone between UTC−11 and
 * UTC+14, a distance from −800 to +800 days (mostly within two weeks), the
 * value's form, and a stray offset. Constructed histories reach each label
 * kind, the year turning inside a week, both stray edges, a zone already on
 * tomorrow, and an unknown zone. The driver records the label and the day
 * key; each law compares its own.
 *
 * Limits: an unreadable due date (an invalid Date, "garbage") is outside the
 * domain; `dueLabel` throws on it. A stray value from UTC−12 itself, or from
 * UTC+13 or +14, reads a day off: nearest-midnight rounding cannot tell it
 * from the neighbouring day. Labels are English (en-US); the iPhone formats
 * with the device's locale.
 */

import {
  differs,
  type Observation,
  oracleProperty,
  pass,
  type Verdict,
  violation,
} from "@tanstack/oracles";
import fc from "fast-check";
import { dueDayKey, dueLabel } from "../src/due-date";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const ZONES = [
  "UTC",
  "Europe/London",
  "America/Los_Angeles",
  "America/St_Johns",
  "Pacific/Pago_Pago",
  "Asia/Kolkata",
  "Pacific/Auckland",
  "Pacific/Kiritimati",
  "Mars/Olympus",
] as const;

const NOW_MIN = Date.UTC(2023, 0, 1);
const NOW_MAX = Date.UTC(2032, 11, 31, 23, 59);

// ---------------------------------------------------------------- histories

interface History {
  now: number;
  zone: string;
  /** Calendar days from today to the due day. */
  distance: number;
  /** How the stored value reaches the call. */
  form: "date" | "iso";
  /** Milliseconds the stored value sits from its UTC midnight: [−12h, +12h). */
  stray: number;
}

const historyArb: fc.Arbitrary<History> = fc.record({
  now: fc.integer({ min: NOW_MIN, max: NOW_MAX }),
  zone: fc.constantFrom(...ZONES),
  distance: fc.oneof(
    { weight: 3, arbitrary: fc.integer({ min: -14, max: 14 }) },
    { weight: 1, arbitrary: fc.integer({ min: -800, max: 800 }) },
  ),
  form: fc.constantFrom("date" as const, "iso" as const),
  stray: fc.oneof(
    { weight: 3, arbitrary: fc.constant(0) },
    {
      weight: 1,
      arbitrary: fc.integer({ min: -12 * HOUR_MS, max: 12 * HOUR_MS - 1 }),
    },
  ),
});

// ---------------------------------------------------------------- model

/** Today's calendar day in `zone` as a UTC midnight, or in UTC for a zone Intl rejects. */
function todayIn(now: number, zone: string): number {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
    }).formatToParts(new Date(now));
  } catch {
    return todayIn(now, "UTC");
  }
  const part = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(part("year"), part("month") - 1, part("day"));
}

interface Plan {
  history: History;
  today: number;
  dueDay: number;
  /** The stored value: the due day's midnight, moved by the stray offset. */
  value: number;
}

function resolve(history: History): Plan {
  const today = todayIn(history.now, history.zone);
  const dueDay = today + history.distance * DAY_MS;
  return { history, today, dueDay, value: dueDay + history.stray };
}

interface Expected {
  text: string;
  overdue: boolean;
  dayKey: string;
  showsYear: boolean;
}

function model(plan: Plan): Expected {
  const n = plan.history.distance;
  const due = new Date(plan.dueDay);
  const dayKey = due.toISOString().slice(0, 10);
  if (n < 0) {
    const late = -n;
    return {
      text: `${late} ${late === 1 ? "day" : "days"} overdue`,
      overdue: true,
      dayKey,
      showsYear: false,
    };
  }
  if (n === 0)
    return { text: "Today", overdue: false, dayKey, showsYear: false };
  if (n === 1)
    return { text: "Tomorrow", overdue: false, dayKey, showsYear: false };
  if (n < 7)
    return {
      text: WEEKDAYS[due.getUTCDay()] ?? "",
      overdue: false,
      dayKey,
      showsYear: false,
    };
  const sameYear =
    due.getUTCFullYear() === new Date(plan.today).getUTCFullYear();
  const monthDay = `${MONTHS[due.getUTCMonth()]} ${due.getUTCDate()}`;
  return {
    text: sameYear ? monthDay : `${monthDay}, ${due.getUTCFullYear()}`,
    overdue: false,
    dayKey,
    showsYear: !sameYear,
  };
}

// ---------------------------------------------------------------- driver

function driver(
  plan: Plan,
  observe: (checkpoint: string, value: unknown) => void,
) {
  const stored =
    plan.history.form === "iso"
      ? new Date(plan.value).toISOString()
      : new Date(plan.value);
  try {
    const label = dueLabel(
      stored,
      new Date(plan.history.now),
      plan.history.zone,
    );
    observe("label", { text: label.text, overdue: label.overdue });
    observe("dayKey", dueDayKey(stored));
  } catch (error) {
    observe("error", String(error));
  }
}

const value = (trace: ReadonlyArray<Observation>, checkpoint: string) =>
  trace.find((o) => o.checkpoint === checkpoint)?.value;
const label = (trace: ReadonlyArray<Observation>) =>
  value(trace, "label") as { text: string; overdue: boolean } | undefined;

function crashed(
  trace: ReadonlyArray<Observation>,
  law: string,
): Verdict | undefined {
  const error = value(trace, "error");
  return error === undefined
    ? undefined
    : violation("error", `dueLabel threw: ${String(error)}`, law);
}

function corruptLabel(
  trace: ReadonlyArray<Observation>,
  change: (l: { text: string; overdue: boolean }) => {
    text: string;
    overdue: boolean;
  },
): ReadonlyArray<Observation> {
  return trace.map((o) =>
    o.checkpoint === "label"
      ? { ...o, value: change(o.value as { text: string; overdue: boolean }) }
      : o,
  );
}

// ---------------------------------------------------------------- reach

const STATES = [
  "today",
  "tomorrow",
  "weekday six days out",
  "date seven days out",
  "year turns inside a week",
  "date in another year",
  "one day overdue",
  "many days overdue",
  "stray value at the early edge",
  "stray value just before the late edge",
  "zone already on another day than UTC",
  "zone it does not know",
  "stored as an ISO string",
] as const;

function reached(plan: Plan): string[] {
  const { history, today, dueDay } = plan;
  const n = history.distance;
  const states: string[] = [];
  if (n === 0) states.push("today");
  if (n === 1) states.push("tomorrow");
  if (n === 6) states.push("weekday six days out");
  if (n === 7) states.push("date seven days out");
  const yearTurns =
    new Date(dueDay).getUTCFullYear() !== new Date(today).getUTCFullYear();
  if (n >= 0 && n < 7 && yearTurns) states.push("year turns inside a week");
  if (n >= 7 && yearTurns) states.push("date in another year");
  if (n === -1) states.push("one day overdue");
  if (n <= -100) states.push("many days overdue");
  if (history.stray === -12 * HOUR_MS)
    states.push("stray value at the early edge");
  if (history.stray >= 11 * HOUR_MS)
    states.push("stray value just before the late edge");
  if (history.zone !== "Mars/Olympus" && today !== todayIn(history.now, "UTC"))
    states.push("zone already on another day than UTC");
  if (history.zone === "Mars/Olympus") states.push("zone it does not know");
  if (history.form === "iso") states.push("stored as an ISO string");
  return states;
}

const at = (y: number, m: number, d: number, h = 12) =>
  Date.UTC(y, m - 1, d, h);

const constructed = [
  {
    name: "due today",
    enters: ["today"],
    build: (b: History): History => ({ ...b, distance: 0 }),
  },
  {
    name: "due tomorrow",
    enters: ["tomorrow"],
    build: (b: History): History => ({ ...b, distance: 1 }),
  },
  {
    name: "due six days out",
    enters: ["weekday six days out"],
    build: (b: History): History => ({ ...b, distance: 6 }),
  },
  {
    name: "due seven days out",
    enters: ["date seven days out"],
    build: (b: History): History => ({
      ...b,
      distance: 7,
      now: at(2026, 6, 10),
      zone: "UTC",
    }),
  },
  {
    name: "Jan 2 seen from Dec 30",
    enters: ["year turns inside a week"],
    build: (b: History): History => ({
      ...b,
      now: at(2026, 12, 30),
      zone: "UTC",
      distance: 3,
    }),
  },
  {
    name: "Jan 9 seen from Dec 20",
    enters: ["date in another year"],
    build: (b: History): History => ({
      ...b,
      now: at(2026, 12, 20),
      zone: "UTC",
      distance: 20,
    }),
  },
  {
    name: "one day overdue",
    enters: ["one day overdue"],
    build: (b: History): History => ({ ...b, distance: -1 }),
  },
  {
    name: "four hundred days overdue",
    enters: ["many days overdue"],
    build: (b: History): History => ({ ...b, distance: -400 }),
  },
  {
    name: "local midnight at UTC+12",
    enters: ["stray value at the early edge"],
    build: (b: History): History => ({ ...b, stray: -12 * HOUR_MS }),
  },
  {
    name: "local midnight just after UTC−12",
    enters: ["stray value just before the late edge"],
    build: (b: History): History => ({ ...b, stray: 12 * HOUR_MS - 1 }),
  },
  {
    name: "Kiritimati is already tomorrow",
    enters: ["zone already on another day than UTC"],
    build: (b: History): History => ({
      ...b,
      now: Date.UTC(2026, 9, 14, 23, 30),
      zone: "Pacific/Kiritimati",
    }),
  },
  {
    name: "a zone nobody knows",
    enters: ["zone it does not know"],
    build: (b: History): History => ({ ...b, zone: "Mars/Olympus" }),
  },
  {
    name: "an ISO string from the API",
    enters: ["stored as an ISO string"],
    build: (b: History): History => ({ ...b, form: "iso" }),
  },
];

const histories = {
  arbitrary: historyArb,
  states: STATES,
  runs: 100,
  fixedSeeds: [20261206],
  constructed,
};

// ---------------------------------------------------------------- laws

const TEXT = "what the row says";
oracleProperty({
  id: "due-label/what-the-row-says",
  law: {
    statement:
      'For every due day, moment and zone, with the distance the calendar days from today in that zone to the due day: "Today" at 0, "Tomorrow" at 1, the short weekday from 2 to 6, "Oct 30" from 7 in today\'s year, "Jan 5, 2027" in another year, and "1 day overdue" or "N days overdue" below 0.',
    authority:
      'src/due-date.ts dueLabel ("Today", "Tomorrow", a weekday within the week ("Fri"), otherwise "Oct 30", or "Jan 5, 2027" when the due day isn\'t in today\'s calendar year (in timeZone); past days read "3 days overdue"); src/web/src/components/phone/__tests__/model.test.ts "dueLabel".',
    limits:
      "Moments from 2023 to 2032, distances within 800 days, nine zones. English labels only.",
  },
  owns: ["src/due-date.ts#dueLabel", "src/due-date.ts#dueDayKey"],
  histories,
  resolve,
  model: (plan) => model(plan),
  reached: (plan) => reached(plan),
  driver,
  check: (_plan, trace, expected) =>
    crashed(trace, TEXT) ??
    differs(
      "label",
      TEXT,
      label(trace)?.text,
      expected.text,
      "the label differs",
    ) ??
    pass,
  calibrations: [
    {
      name: "a weekday for a date seven days out",
      law: TEXT,
      history: { constructed: "due seven days out" },
      corrupt: (trace) => corruptLabel(trace, (l) => ({ ...l, text: "Fri" })),
    },
  ],
});

const OVERDUE = "overdue";
oracleProperty({
  id: "due-label/overdue",
  law: {
    statement:
      "For every due day, moment and zone, overdue is true exactly when the due day is before today in that zone.",
    authority:
      'src/due-date.ts DueLabel.overdue and dueLabel ("past days read \'3 days overdue\'"); PRINCIPLES.md "Destructive and overdue red".',
    limits: "As for the label.",
  },
  owns: ["src/due-date.ts#dueLabel", "src/due-date.ts#dueDayKey"],
  histories,
  resolve,
  model: (plan) => model(plan),
  reached: (plan) => reached(plan),
  driver,
  check: (_plan, trace, expected) =>
    crashed(trace, OVERDUE) ??
    differs(
      "label",
      OVERDUE,
      label(trace)?.overdue,
      expected.overdue,
      "the overdue flag differs",
    ) ??
    pass,
  calibrations: [
    {
      name: "today marked overdue",
      law: OVERDUE,
      history: { constructed: "due today" },
      corrupt: (trace) => corruptLabel(trace, (l) => ({ ...l, overdue: true })),
    },
  ],
});

const DAY = "which day a stored value is";
oracleProperty({
  id: "due-label/which-day-a-stored-value-is",
  law: {
    statement:
      "For every stored due value, as a Date or an ISO string, dueDayKey reads the UTC calendar day of its nearest UTC midnight: a canonical midnight reads as itself, and a value from twelve hours before it up to (not including) twelve hours after reads as that day.",
    authority:
      'src/due-date.ts header ("the canonical form is midnight UTC of the picked day", "Rounding to the nearest UTC midnight is a guard for stray non-midnight values"). Decision by Charlie Gleason (GitHub superhighfives), 2026-12-06: the guard\'s range is the one rounding can keep, local midnights from after UTC−12 up to UTC+12.',
    limits:
      "Values from UTC−12 itself, UTC+13 or UTC+14 read a day off. An unreadable value is outside the domain.",
  },
  owns: ["src/due-date.ts#dueLabel", "src/due-date.ts#dueDayKey"],
  histories,
  resolve,
  model: (plan) => model(plan),
  reached: (plan) => reached(plan),
  driver,
  check: (_plan, trace, expected) =>
    crashed(trace, DAY) ??
    differs(
      "dayKey",
      DAY,
      value(trace, "dayKey"),
      expected.dayKey,
      "the stored day differs",
    ) ??
    pass,
  calibrations: [
    {
      name: "the early edge read as the day before",
      law: DAY,
      history: { constructed: "local midnight at UTC+12" },
      corrupt: (trace, plan) =>
        trace.map((o) =>
          o.checkpoint === "dayKey"
            ? {
                ...o,
                value: new Date(plan.dueDay - DAY_MS)
                  .toISOString()
                  .slice(0, 10),
              }
            : o,
        ),
    },
  ],
});

const NO_YEAR = "no year within a week";
oracleProperty({
  id: "due-label/no-year-within-a-week",
  law: {
    statement:
      "For every due day from today to six days out, in any moment and zone, the label shows no year, even when the due day is in the next calendar year.",
    authority:
      'src/web/src/components/phone/__tests__/model.test.ts "never adds a year to Today, Tomorrow or a weekday".',
    limits: "As for the label.",
  },
  owns: ["src/due-date.ts#dueLabel", "src/due-date.ts#dueDayKey"],
  histories,
  resolve,
  model: (plan) => model(plan),
  reached: (plan) => reached(plan),
  driver,
  check: (_plan, trace, expected) =>
    crashed(trace, NO_YEAR) ??
    differs(
      "label",
      NO_YEAR,
      /\b\d{4}\b/.test(label(trace)?.text ?? ""),
      expected.showsYear,
      "the label shows a year where it should not, or hides one it owes",
    ) ??
    pass,
  calibrations: [
    {
      name: "Sat, 2027 across the new year",
      law: NO_YEAR,
      history: { constructed: "Jan 2 seen from Dec 30" },
      corrupt: (trace) =>
        corruptLabel(trace, (l) => ({ ...l, text: `${l.text}, 2027` })),
    },
  ],
});
