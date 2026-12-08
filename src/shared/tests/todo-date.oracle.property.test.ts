/**
 * This oracle owns the typed-date promise that `parseTodoDate(text, { now,
 * timeZone })` makes when someone adds a todo: which words in the text are
 * its due date, which calendar day they mean, what title is left, and where
 * the words sit. It owns `src/todo-date.ts#parseTodoDate`.
 *
 * ```ts
 * parseTodoDate("Pay rent tomorrow", { now, timeZone }) // → title "Pay rent", due the day after today in timeZone
 * parseTodoDate("Plan on fri", { now })                 // → due the next Friday after today, 1 to 7 days out
 * parseTodoDate("Celebrate feb 29", { now })            // → due the first Feb 29 on or after today, however far
 * parseTodoDate("Call Mum about Sunday lunch")          // → title unchanged, no due day
 * parseTodoDate("  x tomorrow").matched                 // → start and end point at "tomorrow" in "  x tomorrow"
 * ```
 *
 * "Celebrate feb 29" on 2027-03-01 is due 2028-02-29. Typed on 2026-12-05,
 * the next Feb 29 is still 2028-02-29: two years ahead, not one, and "next
 * year" is not a leap year.
 *
 * Three parts decide every answer. The phrase is the one run of words that
 * names a day: a relative word (today, tonight, tomorrow, tmrw) anywhere, or
 * a weekday, "next week" or a month date at the very end, each optionally
 * after on, by or due. The day is today in the caller's zone, stepped by the
 * phrase. The cut is the title: the text with the phrase taken out.
 *
 * For every todo text, the phrase is the end-of-text weekday, "next week" or
 * month date when there is one that names a real day, and otherwise the
 * relative word; a word inside a longer word ("today's", "Tomorrowland",
 * "pre-fri") or a weekday before the end is never a phrase (todo-date.ts
 * header; fixtures "end-of-text date wins over a relative word", "weekday
 * mid-sentence does not parse"). On, by and due belong to any phrase,
 * relative words included, so "Plan on tomorrow" leaves "Plan". For every
 * moment and IANA zone, today is the calendar day there, or in UTC for a
 * zone it does not know; today and tonight mean today, tomorrow and tmrw
 * the next day, a weekday the next such day after today (one to seven days
 * out), "next week" the Monday after today, and a month date the first day
 * with that month and day on or after today, however many years ahead; a
 * month and day that never exist name nothing. For every text, the title is
 * the trimmed text with the phrase cut out and the cut closed with one
 * space, or none before punctuation; when that leaves no letter or digit,
 * or there is no phrase, nothing is parsed and the title is the trimmed
 * text. For every phrase, `matched.start` and `matched.end` are UTF-16
 * offsets into the text as passed in, leading whitespace included. And for
 * every string and zone string, the call returns.
 *
 * The model is one pure function of the history: it renders nothing from
 * production, finds today with `Intl.DateTimeFormat#formatToParts`, steps
 * the day with its own tables, and computes the title and offsets from where
 * the history put the phrase. The histories build texts from title words,
 * inert look-alikes, at most one relative word anywhere, at most one end
 * phrase, any capitalisation, leading and trailing whitespace, moments from
 * 2023 to 2032 and zones on both sides of UTC. Constructed histories reach
 * Feb 29 more than a year out, a date equal to today, impossible days, a
 * phrase that would empty the title, and leading whitespace. The driver
 * records title, due day, match and any throw; each law's check compares its
 * own observation.
 *
 * Limits: a phrase's inner spacing is one space, so runs of spaces or tabs
 * inside "next  week" are not generated. Punctuation right after an
 * end-of-text phrase ("Dinner fri.") is not generated: nothing decides
 * whether that phrase is still at the end. Ordinals are the correct ones
 * ("1st", "22nd"); "1th" is not generated. A text holds at most one
 * relative word, so which of two counts is not checked. Spellings of
 * weekdays and months are the ones `TODO_DATE_PATTERNS` lists.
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
import { parseTodoDate } from "../src/todo-date";

const DAY_MS = 86_400_000;

// ---------------------------------------------------------------- vocabulary
// The spellings a person may type. Weekday and month spellings come from
// TODO_DATE_PATTERNS (todo-date.ts), the documented list; the numbers they
// mean come from the calendar, not from production's tables.

// Every prefix of a weekday name from its three-letter form up to the full
// name, plus "weds".
const WEEKDAY_SPELLINGS: ReadonlyArray<readonly [string, number]> = [
  ["sunday", 0],
  ["sunda", 0],
  ["sund", 0],
  ["sun", 0],
  ["monday", 1],
  ["monda", 1],
  ["mond", 1],
  ["mon", 1],
  ["tuesday", 2],
  ["tuesda", 2],
  ["tuesd", 2],
  ["tues", 2],
  ["tue", 2],
  ["wednesday", 3],
  ["wednesda", 3],
  ["wednesd", 3],
  ["wednes", 3],
  ["wedne", 3],
  ["wedn", 3],
  ["weds", 3],
  ["wed", 3],
  ["thursday", 4],
  ["thursda", 4],
  ["thursd", 4],
  ["thurs", 4],
  ["thur", 4],
  ["thu", 4],
  ["friday", 5],
  ["frida", 5],
  ["frid", 5],
  ["fri", 5],
  ["saturday", 6],
  ["saturda", 6],
  ["saturd", 6],
  ["satur", 6],
  ["satu", 6],
  ["sat", 6],
];
const WEEKDAY_OF = new Map(WEEKDAY_SPELLINGS);

const MONTH_SPELLINGS: ReadonlyArray<readonly [string, number]> = [
  ["january", 1],
  ["jan", 1],
  ["february", 2],
  ["feb", 2],
  ["march", 3],
  ["mar", 3],
  ["april", 4],
  ["apr", 4],
  ["may", 5],
  ["june", 6],
  ["jun", 6],
  ["july", 7],
  ["jul", 7],
  ["august", 8],
  ["aug", 8],
  ["september", 9],
  ["sept", 9],
  ["sep", 9],
  ["october", 10],
  ["oct", 10],
  ["november", 11],
  ["nov", 11],
  ["december", 12],
  ["dec", 12],
];
const MONTH_OF = new Map(MONTH_SPELLINGS);

const RELATIVE_WORDS = ["today", "tonight", "tomorrow", "tmrw"] as const;
type RelativeWord = (typeof RELATIVE_WORDS)[number];
/** Days after today each relative word means (header: today, tonight, tomorrow, tmrw). */
const RELATIVE_AHEAD: Record<RelativeWord, number> = {
  today: 0,
  tonight: 0,
  tomorrow: 1,
  tmrw: 1,
};

const PREFIXES = ["", "on", "by", "due"] as const;
type Prefix = (typeof PREFIXES)[number];
const CASES = ["lower", "upper", "title"] as const;
type Case = (typeof CASES)[number];

/** Ordinary title words: none is a date word, a prefix, or a number. */
const TITLE_WORDS = [
  "Pay",
  "rent",
  "Call",
  "Mum",
  "the",
  "bank",
  "Celebrate",
  "Dinner",
  "with",
  "Sam",
  "Mix",
  "EP",
  "Plan",
  "offsite",
  "Café",
  "naïve",
  "日本",
  "🎉",
  "—",
] as const;
/** Look-alikes that are never a phrase wherever they sit (fixtures). */
const INERT_WORDS = [
  "today's",
  "tomorrow’s",
  "Tomorrowland",
  "pre-fri",
  "next week's",
  "30 day",
  "fridge",
  "fridays",
  "wedding",
  "Saturn",
  "month",
  "sundae",
] as const;
const WORDS = [...TITLE_WORDS, ...INERT_WORDS] as const;

const ZONES = [
  "UTC",
  "Europe/London",
  "America/Los_Angeles",
  "Pacific/Auckland",
  "Asia/Tokyo",
  "Asia/Kolkata",
  "Pacific/Kiritimati",
  "Pacific/Pago_Pago",
  "Mars/Olympus",
] as const;

const PADDING = ["", " ", "  ", "\t", "\n"] as const;
const SEPARATORS = [" ", "  ", "\t"] as const;
const PUNCTUATION = ["", ".", ",", "!", "?", ";", ":"] as const;

const NOW_MIN = Date.UTC(2023, 0, 1);
const NOW_MAX = Date.UTC(2032, 11, 31, 23, 59);

// ---------------------------------------------------------------- histories

interface Relative {
  word: RelativeWord;
  prefix: Prefix;
  case: Case;
  /** Index among the title words where it sits; past the end means last. */
  at: number;
  punct: (typeof PUNCTUATION)[number];
}

type EndPhrase =
  | { kind: "weekday"; spelling: string; prefix: Prefix; case: Case }
  | { kind: "nextWeek"; prefix: Prefix; case: Case }
  | {
      kind: "monthDay";
      spelling: string;
      day: number;
      pad: boolean;
      ordinal: boolean;
      dayFirst: boolean;
      prefix: Prefix;
      case: Case;
    };

interface History {
  words: string[];
  sep: (typeof SEPARATORS)[number];
  lead: (typeof PADDING)[number];
  trail: (typeof PADDING)[number];
  relative: Relative | null;
  end: EndPhrase | null;
  now: number;
  zone: string;
}

const prefixArb = fc.constantFrom(...PREFIXES);
const caseArb = fc.constantFrom(...CASES);

const relativeArb: fc.Arbitrary<Relative> = fc.record({
  word: fc.constantFrom(...RELATIVE_WORDS),
  prefix: prefixArb,
  case: caseArb,
  at: fc.integer({ min: 0, max: 5 }),
  punct: fc.constantFrom(...PUNCTUATION),
});

const endArb: fc.Arbitrary<EndPhrase> = fc.oneof(
  fc.record({
    kind: fc.constant("weekday" as const),
    spelling: fc.constantFrom(...WEEKDAY_SPELLINGS.map(([s]) => s)),
    prefix: prefixArb,
    case: caseArb,
  }),
  fc.record({
    kind: fc.constant("nextWeek" as const),
    prefix: prefixArb,
    case: caseArb,
  }),
  fc.record({
    kind: fc.constant("monthDay" as const),
    spelling: fc.constantFrom(...MONTH_SPELLINGS.map(([s]) => s)),
    // 0 and 32–39 never exist; 29–31 exist only in some months or years.
    day: fc.integer({ min: 0, max: 39 }),
    pad: fc.boolean(),
    ordinal: fc.boolean(),
    dayFirst: fc.boolean(),
    prefix: prefixArb,
    case: caseArb,
  }),
);

const historyArb: fc.Arbitrary<History> = fc.record({
  words: fc.array(fc.constantFrom(...WORDS), { maxLength: 5 }),
  sep: fc.constantFrom(...SEPARATORS),
  lead: fc.constantFrom(...PADDING),
  trail: fc.constantFrom(...PADDING),
  relative: fc.option(relativeArb, { nil: null }),
  end: fc.option(endArb, { nil: null }),
  now: fc.integer({ min: NOW_MIN, max: NOW_MAX }),
  zone: fc.constantFrom(...ZONES),
});

// ---------------------------------------------------------------- rendering
// The plan is the text and where each phrase sits in it. The model and the
// driver both read it; neither reads production to build it.

interface Span {
  text: string;
  start: number;
  end: number;
}

interface Plan {
  history: History;
  input: string;
  relative: Span | null;
  end: Span | null;
}

function cased(text: string, c: Case): string {
  if (c === "upper") return text.toUpperCase();
  if (c === "title")
    return text.replace(/(^|\s)(\S)/g, (_, s, ch) => s + ch.toUpperCase());
  return text;
}

function ordinalSuffix(day: number): string {
  if (day % 100 >= 11 && day % 100 <= 13) return "th";
  return ["th", "st", "nd", "rd"][day % 10] ?? "th";
}

function endCore(end: EndPhrase): string {
  if (end.kind === "weekday") return end.spelling;
  if (end.kind === "nextWeek") return "next week";
  const digits = end.pad && end.day < 10 ? `0${end.day}` : `${end.day}`;
  const day = end.ordinal ? digits + ordinalSuffix(end.day) : digits;
  return end.dayFirst ? `${day} ${end.spelling}` : `${end.spelling} ${day}`;
}

function phraseText(prefix: Prefix, core: string, c: Case): string {
  return cased(prefix ? `${prefix} ${core}` : core, c);
}

function resolve(history: History): Plan {
  const tokens: Array<{
    text: string;
    kind: "word" | "relative" | "end";
    punct?: string;
  }> = history.words.map((w) => ({ text: w, kind: "word" as const }));
  if (history.relative) {
    const r = history.relative;
    tokens.splice(Math.min(r.at, tokens.length), 0, {
      text: phraseText(r.prefix, r.word, r.case),
      kind: "relative",
      punct: r.punct,
    });
  }
  if (history.end) {
    const e = history.end;
    tokens.push({
      text: phraseText(e.prefix, endCore(e), e.case),
      kind: "end",
    });
  }
  let input = history.lead;
  let relative: Span | null = null;
  let end: Span | null = null;
  tokens.forEach((token, i) => {
    if (i > 0) input += history.sep;
    const start = input.length;
    input += token.text;
    const span = { text: token.text, start, end: input.length };
    if (token.kind === "relative") relative = span;
    if (token.kind === "end") end = span;
    input += token.punct ?? "";
  });
  input += history.trail;
  return { history, input, relative, end };
}

// ---------------------------------------------------------------- model

interface Expected {
  title: string;
  dueDay: string | null;
  matched: Span | null;
}

/** Today's calendar day in `zone` as y/m/d, or in UTC for a zone Intl rejects. */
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

const isoDay = (utcMidnight: number) =>
  new Date(utcMidnight).toISOString().slice(0, 10);

/** The day an end phrase names, or null when its month and day never exist. */
function endDay(end: EndPhrase, today: number): number | null {
  const weekday = new Date(today).getUTCDay();
  if (end.kind === "weekday") {
    const target = WEEKDAY_OF.get(end.spelling) ?? 0;
    // The next such day after today: one to seven days out.
    return today + (((target - weekday + 6) % 7) + 1) * DAY_MS;
  }
  if (end.kind === "nextWeek") {
    return today + (((1 - weekday + 6) % 7) + 1) * DAY_MS;
  }
  const month = MONTH_OF.get(end.spelling) ?? 0;
  const year = new Date(today).getUTCFullYear();
  // The first day with this month and day on or after today. Any real
  // month/day recurs within eight years (Feb 29 skips at most one century year).
  for (let y = year; y <= year + 8; y++) {
    const candidate = Date.UTC(y, month - 1, end.day);
    const d = new Date(candidate);
    if (d.getUTCMonth() !== month - 1 || d.getUTCDate() !== end.day) continue;
    if (candidate >= today) return candidate;
  }
  return null;
}

const READABLE = /[\p{L}\p{N}]/u;

function cut(trimmed: string, start: number, end: number): string {
  const before = trimmed.slice(0, start).replace(/\s+$/u, "");
  const after = trimmed.slice(end).replace(/^\s+/u, "");
  if (!before) return after;
  if (!after) return before;
  return /^[.,!?;:]/.test(after) ? before + after : `${before} ${after}`;
}

function model(plan: Plan): Expected {
  const { history, input } = plan;
  const trimmed = input.trim();
  const none: Expected = { title: trimmed, dueDay: null, matched: null };
  const today = todayIn(history.now, history.zone);

  let chosen: Span | null = null;
  let day: number | null = null;
  const fromEnd = history.end ? endDay(history.end, today) : null;
  if (plan.end && fromEnd !== null) {
    chosen = plan.end;
    day = fromEnd;
  } else if (plan.relative && history.relative) {
    chosen = plan.relative;
    day = today + RELATIVE_AHEAD[history.relative.word] * DAY_MS;
  }
  if (!chosen || day === null) return none;

  const shift = input.length - input.trimStart().length;
  const title = cut(trimmed, chosen.start - shift, chosen.end - shift).trim();
  if (!READABLE.test(title)) return none;
  return { title, dueDay: isoDay(day), matched: chosen };
}

// ---------------------------------------------------------------- driver

function driver(
  plan: Plan,
  observe: (checkpoint: string, value: unknown) => void,
) {
  try {
    const r = parseTodoDate(plan.input, {
      now: new Date(plan.history.now),
      timeZone: plan.history.zone,
    });
    observe("title", r.title);
    observe("dueDay", r.dueDay ? r.dueDay.toISOString() : null);
    observe("matched", r.matched ? { ...r.matched } : null);
  } catch (error) {
    observe("error", String(error));
  }
}

const value = (trace: ReadonlyArray<Observation>, checkpoint: string) =>
  trace.find((o) => o.checkpoint === checkpoint)?.value;

function crashed(
  trace: ReadonlyArray<Observation>,
  law: string,
): Verdict | undefined {
  const error = value(trace, "error");
  return error === undefined
    ? undefined
    : violation("error", `parseTodoDate threw: ${String(error)}`, law);
}

// ---------------------------------------------------------------- reach

const STATES = [
  "month date more than a year ahead",
  "month date is today",
  "month day that never exists",
  "weekday is today",
  "next week",
  "on before a relative word",
  "end phrase beside a relative word",
  "phrase alone, no title left",
  "leading whitespace before a phrase",
  "zone on another day than UTC",
  "zone it does not know",
  "punctuation after a relative word",
] as const;

function reached(plan: Plan): string[] {
  const { history } = plan;
  const expected = model(plan);
  const today = todayIn(history.now, history.zone);
  const states: string[] = [];
  const end = history.end;
  if (end?.kind === "monthDay") {
    const day = endDay(end, today);
    if (day === null) states.push("month day that never exists");
    else if (day === today) states.push("month date is today");
    else if (day - today > 366 * DAY_MS)
      states.push("month date more than a year ahead");
  }
  if (
    end?.kind === "weekday" &&
    WEEKDAY_OF.get(end.spelling) === new Date(today).getUTCDay()
  )
    states.push("weekday is today");
  if (end?.kind === "nextWeek") states.push("next week");
  if (history.relative?.prefix === "on")
    states.push("on before a relative word");
  if (history.relative && end) states.push("end phrase beside a relative word");
  if (
    (plan.end || plan.relative) &&
    expected.dueDay === null &&
    !READABLE.test(history.words.join(""))
  )
    states.push("phrase alone, no title left");
  if (history.lead && expected.matched)
    states.push("leading whitespace before a phrase");
  if (today !== todayIn(history.now, "UTC") && history.zone !== "Mars/Olympus")
    states.push("zone on another day than UTC");
  if (history.zone === "Mars/Olympus") states.push("zone it does not know");
  if (history.relative?.punct) states.push("punctuation after a relative word");
  return states;
}

// ---------------------------------------------------------------- constructed histories

const at = (y: number, m: number, d: number, h = 12) =>
  Date.UTC(y, m - 1, d, h);

const constructed = [
  {
    name: "feb 29 typed two years before it comes round",
    enters: ["month date more than a year ahead"],
    build: (base: History): History => ({
      ...base,
      words: ["Celebrate"],
      relative: null,
      end: {
        kind: "monthDay",
        spelling: "feb",
        day: 29,
        pad: false,
        ordinal: false,
        dayFirst: false,
        prefix: "",
        case: "lower",
      },
      now: at(2026, 12, 5),
      zone: "UTC",
    }),
  },
  {
    name: "29 feb typed just after a leap day",
    enters: ["month date more than a year ahead"],
    build: (base: History): History => ({
      ...base,
      words: ["Celebrate"],
      relative: null,
      end: {
        kind: "monthDay",
        spelling: "february",
        day: 29,
        pad: false,
        ordinal: true,
        dayFirst: true,
        prefix: "on",
        case: "title",
      },
      now: at(2024, 3, 1),
      zone: "UTC",
    }),
  },
  {
    name: "month date equal to today",
    enters: ["month date is today"],
    build: (base: History): History => ({
      ...base,
      words: ["Dinner"],
      end: {
        kind: "monthDay",
        spelling: "oct",
        day: 14,
        pad: false,
        ordinal: false,
        dayFirst: false,
        prefix: "",
        case: "lower",
      },
      now: at(2026, 10, 14),
      zone: "UTC",
    }),
  },
  {
    name: "a month day that never exists",
    enters: ["month day that never exists"],
    build: (base: History): History => ({
      ...base,
      words: ["Pay", "rent"],
      end: {
        kind: "monthDay",
        spelling: "nov",
        day: 31,
        pad: false,
        ordinal: false,
        dayFirst: true,
        prefix: "",
        case: "lower",
      },
    }),
  },
  {
    name: "weekday equal to today",
    enters: ["weekday is today"],
    build: (base: History): History => ({
      ...base,
      words: ["Dinner", "with", "Sam"],
      lead: "",
      relative: null,
      end: { kind: "weekday", spelling: "wed", prefix: "", case: "lower" },
      now: at(2026, 10, 14),
      zone: "UTC",
    }),
  },
  {
    name: "next week",
    enters: ["next week"],
    build: (base: History): History => ({
      ...base,
      words: ["Plan", "offsite"],
      end: { kind: "nextWeek", prefix: "by", case: "lower" },
    }),
  },
  {
    name: "on before tomorrow",
    enters: ["on before a relative word"],
    build: (base: History): History => ({
      ...base,
      words: ["Plan"],
      lead: "",
      relative: {
        word: "tomorrow",
        prefix: "on",
        case: "lower",
        at: 1,
        punct: "",
      },
      end: null,
      zone: "UTC",
    }),
  },
  {
    name: "tomorrow then fri",
    enters: ["end phrase beside a relative word"],
    build: (base: History): History => ({
      ...base,
      words: ["Pay", "rent"],
      relative: {
        word: "tomorrow",
        prefix: "",
        case: "lower",
        at: 2,
        punct: "",
      },
      end: { kind: "weekday", spelling: "fri", prefix: "", case: "lower" },
    }),
  },
  {
    name: "a phrase and nothing else",
    enters: ["phrase alone, no title left"],
    build: (base: History): History => ({
      ...base,
      words: [],
      relative: {
        word: "tomorrow",
        prefix: "",
        case: "lower",
        at: 0,
        punct: ".",
      },
      end: null,
    }),
  },
  {
    name: "leading spaces before a dated todo",
    enters: ["leading whitespace before a phrase"],
    build: (base: History): History => ({
      ...base,
      words: ["Pay", "rent"],
      lead: "  ",
      relative: {
        word: "tomorrow",
        prefix: "",
        case: "lower",
        at: 2,
        punct: "",
      },
      end: null,
    }),
  },
  {
    name: "Auckland is already tomorrow",
    enters: ["zone on another day than UTC"],
    build: (base: History): History => ({
      ...base,
      words: ["Pay", "rent"],
      relative: {
        word: "tomorrow",
        prefix: "",
        case: "lower",
        at: 2,
        punct: "",
      },
      end: null,
      now: Date.UTC(2026, 9, 14, 23, 30),
      zone: "Pacific/Auckland",
    }),
  },
  {
    name: "a zone nobody knows",
    enters: ["zone it does not know"],
    build: (base: History): History => ({
      ...base,
      words: ["Pay", "rent"],
      relative: {
        word: "today",
        prefix: "due",
        case: "upper",
        at: 2,
        punct: "",
      },
      end: null,
      zone: "Mars/Olympus",
    }),
  },
  {
    name: "tomorrow, then more title",
    enters: ["punctuation after a relative word"],
    build: (base: History): History => ({
      ...base,
      words: ["Call", "the", "bank"],
      relative: { word: "tmrw", prefix: "", case: "title", at: 1, punct: "," },
      end: null,
    }),
  },
];

const histories = {
  arbitrary: historyArb,
  states: STATES,
  runs: 100,
  fixedSeeds: [20261205],
  constructed,
};


function corruptAt(
  trace: ReadonlyArray<Observation>,
  checkpoint: string,
  change: (v: unknown) => unknown,
): ReadonlyArray<Observation> {
  return trace.map((o) =>
    o.checkpoint === checkpoint ? { ...o, value: change(o.value) } : o,
  );
}

// ---------------------------------------------------------------- laws

const WHICH = "which words count";
oracleProperty({
  id: "todo-date/which-words-count",
  law: {
    statement:
      'For every todo text, the matched words are the end-of-text weekday, "next week" or month date (with an optional on, by or due) when it names a real day, otherwise the relative word today, tonight, tomorrow or tmrw (with an optional on, by or due) wherever it sits, otherwise nothing; look-alikes inside longer words never match.',
    authority:
      'src/todo-date.ts header ("count anywhere", "count only at the END"); todo-date-fixtures.json "end-of-text date wins over a relative word", "weekday mid-sentence does not parse". Decision by Charlie Gleason (GitHub superhighfives), 2026-12-05: on, by and due may precede any phrase, relative words included.',
    limits:
      "At most one relative word per text. No punctuation directly after an end-of-text phrase. One space inside a phrase.",
  },
  owns: ["src/todo-date.ts#parseTodoDate"],
  histories,
  resolve,
  model: (plan) => model(plan),
  reached: (plan) => reached(plan),
  driver,
  check: (_plan, trace, expected) =>
    crashed(trace, WHICH) ??
    differs(
      "matched",
      WHICH,
      (value(trace, "matched") as Span | null)?.text ?? null,
      expected.matched?.text ?? null,
      "the words taken as the due date differ",
    ) ??
    pass,
  calibrations: [
    {
      name: "a match that drops its prefix",
      law: WHICH,
      history: { constructed: "next week" },
      corrupt: (trace) =>
        corruptAt(trace, "matched", (v) => ({
          ...(v as Span),
          text: "next week",
        })),
    },
  ],
});

const DAY = "what day it means";
oracleProperty({
  id: "todo-date/what-day-it-means",
  law: {
    statement:
      'For every todo text, moment and zone, with today the calendar day in that zone (UTC for a zone it does not know): today and tonight are due today; tomorrow and tmrw the day after; a weekday the next such day after today, one to seven days out; "next week" the Monday after today; a month date the first day with that month and day on or after today, however many years ahead; and a month and day that never exist give no due day of their own.',
    authority:
      'src/todo-date.ts header ("A weekday equal to today means next week", "\'next week\' means the Monday after today", "A month date that has already passed this year means next year", "computed against \'today\' in the caller\'s IANA time zone"); todo-date-fixtures.json "feb 29 skips to the next leap year", "month date equal to today stays this year", "unknown time zone falls back to UTC".',
    limits: "Moments from 2023 to 2032, in nine zones. Correct ordinals only.",
  },
  owns: ["src/todo-date.ts#parseTodoDate"],
  histories,
  resolve,
  model: (plan) => model(plan),
  reached: (plan) => reached(plan),
  driver,
  check: (_plan, trace, expected) =>
    crashed(trace, DAY) ??
    differs(
      "dueDay",
      DAY,
      value(trace, "dueDay"),
      expected.dueDay === null ? null : `${expected.dueDay}T00:00:00.000Z`,
      "the due day differs",
    ) ??
    pass,
  calibrations: [
    {
      name: "a weekday today that stays today",
      law: DAY,
      history: { constructed: "weekday equal to today" },
      corrupt: (trace) =>
        corruptAt(trace, "dueDay", () => "2026-10-14T00:00:00.000Z"),
    },
  ],
});

const TITLE = "what the title becomes";
oracleProperty({
  id: "todo-date/what-the-title-becomes",
  law: {
    statement:
      "For every todo text, the title is the trimmed text with the matched words cut out and the cut closed with one space, or with none before punctuation; when no words match, or the cut would leave no letter or digit, the title is the trimmed text and nothing is parsed.",
    authority:
      'src/todo-date.ts header ("The title is never empty: when stripping the date would leave nothing, nothing is parsed"); todo-date-fixtures.json "trailing punctuation joins the title", "relative word plus punctuation would leave no words", "extra whitespace around the date".',
    limits:
      "Title words come from a fixed pool of ordinary words, look-alikes and symbols.",
  },
  owns: ["src/todo-date.ts#parseTodoDate"],
  histories,
  resolve,
  model: (plan) => model(plan),
  reached: (plan) => reached(plan),
  driver,
  check: (_plan, trace, expected) =>
    crashed(trace, TITLE) ??
    differs(
      "title",
      TITLE,
      value(trace, "title"),
      expected.title,
      "the title differs",
    ) ??
    pass,
  calibrations: [
    {
      name: "a title that keeps a space before the comma",
      law: TITLE,
      history: { constructed: "tomorrow, then more title" },
      corrupt: (trace) =>
        corruptAt(trace, "title", (v) => String(v).replace(",", " ,")),
    },
  ],
});

const WHERE = "where the match is";
oracleProperty({
  id: "todo-date/where-the-match-is",
  law: {
    statement:
      "For every todo text with matched words, matched.start and matched.end are the UTF-16 offsets of those words in the text as passed in, leading whitespace included, so text.slice(start, end) is matched.text.",
    authority:
      'src/todo-date.ts TodoDateMatch ("UTF-16 offset of the match in the input", "so a UI can show \'Due Fri ×\' and undo it").',
    limits:
      "Checked only when both production and the model report a match; which words match is the law above.",
  },
  owns: ["src/todo-date.ts#parseTodoDate"],
  histories,
  resolve,
  model: (plan) => model(plan),
  reached: (plan) => reached(plan),
  driver,
  // The model knows where it put the phrase; when production matched the same
  // words, its offsets must be those. When it matched other words, the law
  // above reports that, and this one still holds production to its own words.
  check: (plan, trace, expected) => {
    const crash = crashed(trace, WHERE);
    if (crash) return crash;
    const actual = value(trace, "matched") as Span | null;
    if (!actual) return pass;
    const owed =
      expected.matched && expected.matched.text === actual.text
        ? { start: expected.matched.start, end: expected.matched.end }
        : null;
    return (
      differs(
        "matched",
        WHERE,
        plan.input.slice(actual.start, actual.end),
        actual.text,
        "the match's offsets do not point at its words in the input",
      ) ??
      (owed
        ? differs(
            "matched",
            WHERE,
            { start: actual.start, end: actual.end },
            owed,
            "the match's offsets are not where the words were typed",
          )
        : undefined) ??
      pass
    );
  },
  calibrations: [
    {
      name: "offsets counted from the trimmed text",
      law: WHERE,
      history: { constructed: "weekday equal to today" },
      corrupt: (trace) =>
        corruptAt(trace, "matched", (v) => {
          const m = v as Span;
          return { ...m, start: m.start + 1, end: m.end + 1 };
        }),
    },
  ],
});

// ---------------------------------------------------------------- no throw

interface AnyInput {
  text: string;
  zone: string;
  now: number;
}

const TOKENS = [
  " ",
  "tomorrow",
  "fri",
  "on",
  "next",
  "week",
  "oct",
  "feb",
  "29",
  "31",
  "0",
  ".",
  "’",
  " ",
  "\ud800",
  "🎉",
];
const anyInputArb: fc.Arbitrary<AnyInput> = fc.record({
  text: fc.string({
    unit: fc.oneof(
      fc.constantFrom(...TOKENS),
      fc.string({ unit: "binary", minLength: 1, maxLength: 1 }),
    ),
    maxLength: 12,
  }),
  zone: fc.oneof(fc.constantFrom(...ZONES), fc.string({ maxLength: 8 })),
  now: fc.integer({ min: NOW_MIN, max: NOW_MAX }),
});

const RETURNS = "returns for every string";
oracleProperty({
  id: "todo-date/returns-for-every-string",
  law: {
    statement:
      "For every string, moment and zone string, parseTodoDate returns a title string, a due day or null, and a match or null, and never throws.",
    authority:
      'src/todo-date.ts parseTodoDate\'s return type; src/due-date.ts dayKeyIn ("Falls back to UTC for an unknown zone rather than throwing").',
    limits:
      "Moments from 2023 to 2032. Strings of up to twelve units, lone surrogates included.",
  },
  owns: ["src/todo-date.ts#parseTodoDate"],
  histories: {
    arbitrary: anyInputArb,
    states: ["lone surrogate"],
    runs: 100,
    fixedSeeds: [20261205],
    constructed: [
      {
        name: "a lone surrogate after a date",
        enters: ["lone surrogate"],
        build: (base: AnyInput): AnyInput => ({ ...base, text: "fri \ud800" }),
      },
    ],
  },
  model: () => ({ returns: true }),
  reached: (input) =>
    /[\ud800-\udfff]/.test(
      input.text.replace(/[\ud800-\udbff][\udc00-\udfff]/g, ""),
    )
      ? ["lone surrogate"]
      : [],
  driver: (input, observe) => {
    try {
      const r = parseTodoDate(input.text, {
        now: new Date(input.now),
        timeZone: input.zone,
      });
      observe("shape", {
        title: typeof r.title,
        dueDay:
          r.dueDay === null
            ? "null"
            : Number.isFinite(r.dueDay.getTime())
              ? "day"
              : "invalid",
        matched: r.matched === null ? "null" : typeof r.matched.text,
      });
    } catch (error) {
      observe("error", String(error));
    }
  },
  // Two shapes are allowed: a date with its match, or neither.
  check: (_input, trace) => {
    const crash = crashed(trace, RETURNS);
    if (crash) return crash;
    const shape = JSON.stringify(value(trace, "shape"));
    const allowed = [
      JSON.stringify({ title: "string", dueDay: "day", matched: "string" }),
      JSON.stringify({ title: "string", dueDay: "null", matched: "null" }),
    ];
    return allowed.includes(shape)
      ? pass
      : violation(
          "shape",
          `the result's shape is ${shape}, not a dated title or a plain one`,
          RETURNS,
        );
  },
  calibrations: [
    {
      name: "a throw on a lone surrogate",
      law: RETURNS,
      history: { constructed: "a lone surrogate after a date" },
      corrupt: () => [{ checkpoint: "error", value: "RangeError: invalid" }],
    },
  ],
});
