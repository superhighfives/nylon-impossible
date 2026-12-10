/**
 * This oracle owns when the nightly list sweep runs for a user:
 * `isSweepHour(timezone, now)`, asked on every hourly tick (cron `0 * * * *`)
 * for each user's zone. It owns `src/sweep-hour.ts`.
 *
 * ```ts
 * isSweepHour("America/Los_Angeles", 2026-12-10T08:00Z)   // → true: 00:00 there, the day's first tick
 * isSweepHour("America/Los_Angeles", 2026-12-10T09:00Z)   // → false: 01:00, swept already
 * isSweepHour("Asia/Kathmandu", 2026-12-09T18:00Z)         // → true: 23:45 → 00:45, the first tick of the 10th
 * isSweepHour("America/Havana", 2026-03-08T05:00Z)         // → true: 01:00, the day began there (no midnight)
 * ```
 *
 * Why a day's first tick, not its midnight hour? Where a daylight-saving
 * change happens at midnight, there's a day with no 00:xx (Havana, Santiago,
 * Cairo, Beirut: 23:59 becomes 01:00), so a midnight-hour check never swept
 * it, and a day with two (Azores, Havana: 01:00 goes back to 00:00), which
 * swept twice.
 *
 * Two parts decide every answer. The ticks are every whole UTC hour. A tick's
 * local date is the calendar date its instant falls on in the zone (the IANA
 * time zone database).
 *
 * For every time zone and every local day, the sweep runs exactly once, on
 * the first hourly tick whose local date is that day (decision by Charlie
 * Gleason, GitHub superhighfives, 2026-12-10; list-sweep.ts, "For every user
 * whose local midnight just passed").
 *
 * The model finds each tick's local date with `Intl.DateTimeFormat`'s
 * calendar date (never its hour), and takes the first tick on the day. The
 * histories choose any of the runtime's time zones and a day from 2025 to
 * 2030, and check every tick from 40 hours before that day's noon UTC to 40
 * hours after. Constructed histories reach a day with no midnight, a day with
 * two, a 45-minute offset and UTC+14.
 *
 * For every zone name the time zone database doesn't know, the sweep never
 * runs, so one user's bad zone can't stop everyone's sweep, and their todos
 * never move at a guessed time (decision by Charlie Gleason, GitHub
 * superhighfives, 2026-12-10; sweep-hour.ts).
 *
 * Limits: zones as the runtime's time zone database has them; unknown names
 * are ones it rejects (a typo, an empty name, a space for an underscore).
 */

import {
  type Observation,
  oracleProperty,
  pass,
  type Verdict,
  violation,
} from "@tanstack/oracles";
import fc from "fast-check";
import { isSweepHour } from "../src/sweep-hour";

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const FIRST_DAY = Date.UTC(2025, 0, 1);
const ZONES = Intl.supportedValuesOf("timeZone");
/** Spelled Asia/Katmandu or Asia/Kathmandu, by ICU version. */
const KATHMANDU =
  ZONES.find((z) => z === "Asia/Kathmandu" || z === "Asia/Katmandu") ??
  "Asia/Katmandu";

interface History {
  zone: string;
  /** Days after Jan 1 2025: the day is the zone's date at that day's noon UTC. */
  day: number;
}

const historyArb: fc.Arbitrary<History> = fc.record({
  zone: fc.constantFrom(...ZONES),
  day: fc.integer({ min: 0, max: 6 * 365 - 1 }),
});

const dateIn = (zone: string, t: number) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(t));

interface Plan {
  history: History;
  /** The local date under test, YYYY-MM-DD. */
  date: string;
  /** Every whole UTC hour around it. */
  ticks: number[];
}

function resolve(history: History): Plan {
  const noon = FIRST_DAY + history.day * DAY_MS + 12 * HOUR_MS;
  const ticks: number[] = [];
  for (let t = noon - 40 * HOUR_MS; t <= noon + 40 * HOUR_MS; t += HOUR_MS)
    ticks.push(t);
  return { history, date: dateIn(history.zone, noon), ticks };
}

/** The first tick whose local date is the day. */
function model(plan: Plan): number[] {
  const first = plan.ticks.find(
    (t) => dateIn(plan.history.zone, t) === plan.date,
  );
  return first === undefined ? [] : [first];
}

function driver(
  plan: Plan,
  observe: (checkpoint: string, value: unknown) => void,
) {
  try {
    const swept = plan.ticks.filter(
      (t) =>
        dateIn(plan.history.zone, t) === plan.date &&
        isSweepHour(plan.history.zone, new Date(t)),
    );
    observe("sweeps", swept);
  } catch (error) {
    observe("error", String(error));
  }
}

const value = (trace: ReadonlyArray<Observation>, checkpoint: string) =>
  trace.find((o) => o.checkpoint === checkpoint)?.value;

const STATES = [
  "a day with no midnight",
  "a day with two midnights",
  "a 45-minute offset",
  "UTC+14",
] as const;

/** Hours in the day, from its ticks: 23 where midnight is skipped, 25 where it repeats. */
function reached(plan: Plan): string[] {
  const states: string[] = [];
  const onDay = plan.ticks.filter(
    (t) => dateIn(plan.history.zone, t) === plan.date,
  );
  if (onDay.length === 23 && STARTS_AT_ONE(plan, onDay[0]))
    states.push(STATES[0]);
  if (onDay.length === 25 && hourIn(plan.history.zone, onDay[1]) === 0)
    states.push(STATES[1]);
  if (plan.history.zone === KATHMANDU) states.push(STATES[2]);
  if (plan.history.zone === "Pacific/Kiritimati") states.push(STATES[3]);
  return states;
}

const hourIn = (zone: string, t: number) =>
  Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: zone,
      hour: "2-digit",
      hourCycle: "h23",
    }).format(new Date(t)),
  );
const STARTS_AT_ONE = (plan: Plan, first: number | undefined) =>
  first !== undefined && hourIn(plan.history.zone, first) === 1;

const dayOf = (y: number, m: number, d: number) =>
  (Date.UTC(y, m - 1, d) - FIRST_DAY) / DAY_MS;

const constructed = [
  {
    name: "Havana, Mar 8 2026: 23:59 becomes 01:00",
    enters: [STATES[0]],
    build: (): History => ({ zone: "America/Havana", day: dayOf(2026, 3, 8) }),
  },
  {
    name: "Santiago, Sep 6 2026: 23:59 becomes 01:00",
    enters: [STATES[0]],
    build: (): History => ({
      zone: "America/Santiago",
      day: dayOf(2026, 9, 6),
    }),
  },
  {
    name: "Azores, Oct 25 2026: 01:00 goes back to 00:00",
    enters: [STATES[1]],
    build: (): History => ({
      zone: "Atlantic/Azores",
      day: dayOf(2026, 10, 25),
    }),
  },
  {
    name: "Kathmandu, a 45-minute offset",
    enters: [STATES[2]],
    build: (b: History): History => ({ ...b, zone: KATHMANDU }),
  },
  {
    name: "Kiritimati, UTC+14",
    enters: [STATES[3]],
    build: (b: History): History => ({ ...b, zone: "Pacific/Kiritimati" }),
  },
];

const ONCE = "the sweep runs once a local day";
oracleProperty({
  id: "sweep-hour/the-sweep-runs-once-a-local-day",
  law: {
    statement:
      "For every time zone and every local day, the sweep runs exactly once, on the first hourly tick of that day.",
    authority:
      'Decision by Charlie Gleason (GitHub superhighfives), 2026-12-10; list-sweep.ts runListSweep ("For every user whose local midnight just passed").',
    limits: "The runtime's time zone database; days from 2025 to 2030.",
  },
  owns: ["src/sweep-hour.ts#isSweepHour"],
  histories: {
    arbitrary: historyArb,
    states: [...STATES],
    runs: 150,
    fixedSeeds: [20261210],
    constructed,
  },
  resolve,
  model,
  reached,
  driver,
  check: (plan, trace, expected): Verdict => {
    const error = value(trace, "error");
    if (error !== undefined)
      return violation(ONCE, `isSweepHour threw: ${String(error)}`);
    const swept = (value(trace, "sweeps") as number[] | undefined) ?? [];
    const iso = (ts: number[]) =>
      ts.map((t) => new Date(t).toISOString()).join(", ") || "none";
    return swept.length === expected.length &&
      swept.every((t, i) => t === expected[i])
      ? pass
      : violation(
          ONCE,
          `${plan.history.zone} on ${plan.date}: swept at ${iso(swept)}; the day's first tick is ${iso(expected)}`,
        );
  },
  calibrations: [
    {
      name: "Azores swept twice",
      law: ONCE,
      history: { constructed: "Azores, Oct 25 2026: 01:00 goes back to 00:00" },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "sweeps"
            ? {
                ...o,
                value: [
                  ...(o.value as number[]),
                  (o.value as number[])[0] + HOUR_MS,
                ],
              }
            : o,
        ),
    },
  ],
});

// ---------------------------------------------------------------- unknown zones

/** Names the time zone database rejects. */
const UNKNOWN = [
  "America/Nowhere",
  "",
  "Mars/Olympus_Mons",
  "GMT+5",
  "EST5EDT ",
  "America/Los Angeles",
];

interface UnknownHistory {
  zone: string;
  hour: number;
}

const NEVER = "an unknown zone never sweeps";
oracleProperty({
  id: "sweep-hour/an-unknown-zone-never-sweeps",
  law: {
    statement:
      "For every zone name the time zone database doesn't know, the sweep never runs.",
    authority:
      'Decision by Charlie Gleason (GitHub superhighfives), 2026-12-10; sweep-hour.ts ("never sweep this user rather than guessing").',
    limits: "Names the runtime's time zone database rejects.",
  },
  owns: ["src/sweep-hour.ts#isSweepHour"],
  histories: {
    arbitrary: fc.record({
      zone: fc.constantFrom(...UNKNOWN),
      hour: fc.integer({ min: 0, max: 6 * 365 * 24 }),
    }),
    states: ["an unknown zone at a UTC midnight"],
    runs: 60,
    fixedSeeds: [20261210],
    constructed: [
      {
        name: "a typo at UTC midnight",
        enters: ["an unknown zone at a UTC midnight"],
        build: (): UnknownHistory => ({
          zone: "America/Nowhere",
          hour: 24 * 100,
        }),
      },
    ],
  },
  model: () => false,
  reached: (h) =>
    h.hour % 24 === 0 ? ["an unknown zone at a UTC midnight"] : [],
  driver: (h, observe) => {
    const at = new Date(FIRST_DAY + h.hour * HOUR_MS);
    try {
      observe("sweeps", isSweepHour(h.zone, at));
    } catch (error) {
      observe("error", String(error));
    }
  },
  check: (h, trace, expected): Verdict => {
    const error = value(trace, "error");
    if (error !== undefined)
      return violation(
        NEVER,
        `isSweepHour threw for ${JSON.stringify(h.zone)}: ${String(error)}`,
      );
    return value(trace, "sweeps") === expected
      ? pass
      : violation(NEVER, `${JSON.stringify(h.zone)} swept`);
  },
  calibrations: [
    {
      name: "a typo sweeps",
      law: NEVER,
      history: { constructed: "a typo at UTC midnight" },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "sweeps" ? { ...o, value: true } : o,
        ),
    },
  ],
});
