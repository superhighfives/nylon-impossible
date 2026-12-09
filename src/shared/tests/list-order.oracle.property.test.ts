/**
 * This oracle owns reordering your lists: the positions
 * `listMoves(lists, id, to)` writes when a list is dragged to slot `to`, the
 * ones `stepMoves(lists, id, ±1)` writes for ⌥↑ and ⌥↓, and the lists
 * `applyMoves` returns with them written in. It owns `src/list-order.ts`.
 *
 * ```ts
 * listMoves([a0, a1, a2, a3], "l0", 2)              // → [l0 → a2V]: one write, between its new neighbours
 * listMoves([Home a0, Work a1, Trip a2, Gym a2], "Home", 2)
 *                                                   // → Work a0, Trip a1, Home a2, Gym a3: every list numbered afresh
 * listMoves([a0, a0, a1], "l2", 1)                  // → [l1 → a2]: only positions that change are sent
 * listMoves(lists, "l1", 1)                         // → []: already in that slot
 * stepMoves(lists, first, -1)                       // → []: nothing above the first list
 * ```
 *
 * Why does a drag sometimes write every list? Two lists added on two devices
 * after the same last list get the same position, and no key sorts strictly
 * between a tied pair. The iPhone used to ask for one anyway and crashed.
 *
 * Two parts decide every answer. The slot is where the drop puts the list
 * among the others, clamped to the first and last. The neighbours are the
 * lists either side of the slot: when both exist and share a position, the
 * neighbours are tied, and the only way to put the list between them is to
 * number the lists afresh.
 *
 * For every set of your lists in position order (ties allowed) and every
 * drag to a slot, once the moves are applied the dragged list's position is
 * strictly after every list before its slot and strictly before every list
 * after it, the other lists keep their order, and every position is a valid
 * key, so the next drag can't fail (list-order.ts, listMoves: "the positions
 * that put list `id` at slot `to`"). For every drag, when the neighbours
 * aren't tied only the dragged list is written; when they are, every list
 * ends with a position of its own, and only lists whose position changed are
 * written ("one new position between its new neighbours", "only the ones
 * whose position changes are returned"). A drag to the slot a list is
 * already in, or of a list that isn't yours, writes nothing, and a slot past
 * either end means first or last. For every ⌥↑ or ⌥↓, the list moves one
 * place, and nothing moves past the first or last list (stepMoves).
 *
 * The model works out the order the drop asks for from the slot alone and
 * judges the written positions by plain string comparison, the order the
 * server (`ORDER BY position`) and both apps sort by. It knows the key format
 * itself: an integer part whose length the head letter sets, then base-62
 * digits that don't end in 0. The histories choose up to eight lists from a
 * pool of keys the apps make (before the first, between two, after the
 * last, a longer integer part), so ties come up often; a list or an id that
 * isn't one; and a slot from two before the start to two past the end.
 * Constructed histories reach tied neighbours, a tie elsewhere, a renumber
 * that keeps some positions, each end, a no-op, and the clamps.
 *
 * Limits: positions are keys the apps make; the API accepts any string, and
 * a position that isn't a key makes `fractional-indexing` throw. Which of
 * two tied lists shows first is up to each client, so the order law reads
 * tied positions as either order. The iPhone's `ListOrder.swift` is held to
 * this rule by `list-order-fixtures.json`, not by this oracle.
 */
import fc from "fast-check";
import {
  type Observation,
  oracleProperty,
  pass,
  type Verdict,
  violation,
} from "@tanstack/oracles";
import { applyMoves, listMoves, stepMoves } from "../src/list-order";

// ---------------------------------------------------------------- keys

/**
 * Keys as `generateKeyBetween` makes them, in order: before "a0", between
 * two keys, after the last, and past "a9" where the integer part grows.
 */
const POOL = ["Zy", "Zz", "a0", "a0G", "a0V", "a1", "a1V", "a2", "a3", "a9", "b10", "b11"] as const;

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/**
 * A fractional-indexing key: a head letter that sets the integer part's
 * length (a → 2, b → 3 …; Z → 2, Y → 3 …), base-62 digits, and a fraction
 * that doesn't end in 0. The smallest integer, "A" and 26 zeros, has no key
 * below it and isn't one.
 */
function isKey(key: string): boolean {
  const head = key.charCodeAt(0);
  const length =
    head >= 97 && head <= 122 ? head - 97 + 2 : head >= 65 && head <= 90 ? 90 - head + 2 : 0;
  if (length === 0 || key.length < length) return false;
  if (key === `A${"0".repeat(26)}`) return false;
  if (![...key.slice(1)].every((c) => DIGITS.includes(c))) return false;
  return !key.slice(length).endsWith("0");
}

// ---------------------------------------------------------------- histories

interface Positioned {
  id: string;
  position: string;
}

interface History {
  /** Indexes into POOL, one per list; sorted, so repeats are ties. */
  picks: number[];
  /** Which list moves (modulo the count), unless `stranger`. */
  who: number;
  /** Drag an id that isn't one of the lists. */
  stranger: boolean;
  /** The drop's slot among the other lists. */
  to: number;
}

interface StepHistory {
  picks: number[];
  who: number;
  stranger: boolean;
  up: boolean;
}

const picksArb = fc.array(fc.integer({ min: 0, max: POOL.length - 1 }), { maxLength: 8 });
const whoArb = fc.integer({ min: 0, max: 7 });
const strangerArb = fc.oneof({ weight: 9, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant(true) });

const historyArb: fc.Arbitrary<History> = fc.record({
  picks: picksArb,
  who: whoArb,
  stranger: strangerArb,
  to: fc.integer({ min: -2, max: 10 }),
});

const stepArb: fc.Arbitrary<StepHistory> = fc.record({
  picks: picksArb,
  who: whoArb,
  stranger: strangerArb,
  up: fc.boolean(),
});

interface Plan {
  lists: Positioned[];
  id: string;
  /** The slot asked for: `to` for a drag, one place up or down for a step. */
  to: number;
  /** For ⌥↑ (-1) and ⌥↓ (1); absent for a drag. */
  step?: 1 | -1;
}

function listsOf(picks: number[]): Positioned[] {
  return [...picks]
    .sort((a, b) => a - b)
    .map((pick, i) => ({ id: `l${i}`, position: POOL[pick] ?? "a0" }));
}

function idOf(lists: Positioned[], who: number, stranger: boolean): string {
  return stranger || lists.length === 0 ? "stranger" : `l${who % lists.length}`;
}

function resolve(history: History): Plan {
  const lists = listsOf(history.picks);
  return { lists, id: idOf(lists, history.who, history.stranger), to: history.to };
}

function resolveStep(history: StepHistory): Plan {
  const lists = listsOf(history.picks);
  const id = idOf(lists, history.who, history.stranger);
  const step = history.up ? -1 : 1;
  return { lists, id, to: lists.findIndex((l) => l.id === id) + step, step };
}

// ---------------------------------------------------------------- model

interface Expected {
  /** Ids in the order the drop asks for, or null when nothing should move. */
  order: string[] | null;
  /** The dragged list's index in `order`. */
  slot: number;
  /** Both neighbours exist and share a position. */
  tied: boolean;
}

function model(plan: Plan): Expected {
  const { lists, id } = plan;
  const from = lists.findIndex((l) => l.id === id);
  const others = lists.filter((l) => l.id !== id);
  // A drag clamps its slot to the ends; a step past either end is nothing.
  const slot = plan.step ? plan.to : Math.min(Math.max(plan.to, 0), others.length);
  if (from < 0 || slot === from || slot < 0 || slot > others.length) {
    return { order: null, slot: -1, tied: false };
  }
  const order = others.map((l) => l.id);
  order.splice(slot, 0, id);
  const prev = others[slot - 1];
  const next = others[slot];
  return { order, slot, tied: !!prev && !!next && prev.position === next.position };
}

// ---------------------------------------------------------------- driver

function driver(plan: Plan, observe: (checkpoint: string, value: unknown) => void) {
  try {
    const moves = plan.step
      ? stepMoves(plan.lists, plan.id, plan.step)
      : listMoves(plan.lists, plan.id, plan.to);
    observe(
      "moves",
      moves.map((m) => ({ id: m.id, position: m.position })),
    );
    observe(
      "applied",
      applyMoves(plan.lists, moves).map((l) => ({ id: l.id, position: l.position })),
    );
  } catch (error) {
    observe("error", String(error));
  }
}

const value = (trace: ReadonlyArray<Observation>, checkpoint: string) =>
  trace.find((o) => o.checkpoint === checkpoint)?.value;

function observed(trace: ReadonlyArray<Observation>) {
  return {
    error: value(trace, "error"),
    moves: (value(trace, "moves") ?? []) as Positioned[],
    applied: (value(trace, "applied") ?? []) as Positioned[],
  };
}

/**
 * The order law, shared by a drag and a step: `applied` is `lists` with the
 * moves written in; every position is a key; in the asked-for order positions
 * never go down, and the moved list is strictly between its neighbours.
 */
function orderVerdict(plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected, law: string): Verdict | undefined {
  const { error, moves, applied } = observed(trace);
  if (error !== undefined) return violation("error", `threw: ${String(error)}`, law);
  const written = new Map(moves.map((m) => [m.id, m.position]));
  if (written.size !== moves.length) return violation("moves", "a list is written twice", law);
  for (const m of moves) {
    if (!plan.lists.some((l) => l.id === m.id)) return violation("moves", `writes ${m.id}, which isn't a list`, law);
  }
  const want = plan.lists.map((l) => ({ id: l.id, position: written.get(l.id) ?? l.position }));
  if (JSON.stringify(applied) !== JSON.stringify(want)) {
    return violation("applied", "applyMoves doesn't return the lists with the moves written in", law);
  }
  const bad = applied.find((l) => !isKey(l.position));
  if (bad) return violation("applied", `${bad.id} is at ${bad.position}, which isn't a key`, law);
  if (expected.order === null) return undefined;
  const at = new Map(applied.map((l) => [l.id, l.position]));
  const positions = expected.order.map((id) => at.get(id) ?? "");
  for (let i = 1; i < positions.length; i++) {
    const strict = i === expected.slot || i === expected.slot + 1;
    const before = positions[i - 1] ?? "";
    const after = positions[i] ?? "";
    if (strict ? before >= after : before > after) {
      return violation(
        "applied",
        `${expected.order[i - 1]} (${before}) and ${expected.order[i]} (${after}) aren't in the order the drop asks for: ${expected.order.join(", ")}`,
        law,
      );
    }
  }
  return undefined;
}

// ---------------------------------------------------------------- reach

const STATES = [
  "the neighbours are tied",
  "a tie elsewhere",
  "a renumber that keeps some positions",
  "to the first place",
  "to the last place",
  "already in that slot",
  "not one of your lists",
  "a slot past either end",
] as const;

function reached(plan: Plan, trace: ReadonlyArray<Observation>, expected: Expected): string[] {
  const states: string[] = [];
  const positions = plan.lists.map((l) => l.position);
  const ties = positions.some((p, i) => i > 0 && p === positions[i - 1]);
  const from = plan.lists.findIndex((l) => l.id === plan.id);
  if (from < 0) states.push("not one of your lists");
  else if (expected.order === null) states.push("already in that slot");
  if (expected.order !== null) {
    if (expected.tied) {
      states.push("the neighbours are tied");
      if (observed(trace).moves.length < plan.lists.length) states.push("a renumber that keeps some positions");
    } else if (ties) states.push("a tie elsewhere");
    if (expected.slot === 0) states.push("to the first place");
    if (expected.slot === plan.lists.length - 1) states.push("to the last place");
  }
  if (from >= 0 && (plan.to < 0 || plan.to > plan.lists.length - 1)) states.push("a slot past either end");
  return states;
}

// POOL indexes: Zz 1, a0 2, a1 5, a2 7, a3 8.
const constructed = [
  {
    name: "Home dragged between Trip and Gym, both at a2",
    enters: ["the neighbours are tied"],
    build: (b: History): History => ({ ...b, picks: [2, 5, 7, 7], who: 0, stranger: false, to: 2 }),
  },
  {
    name: "a drag between distinct neighbours",
    enters: [],
    build: (b: History): History => ({ ...b, picks: [2, 5, 7, 8], who: 0, stranger: false, to: 2 }),
  },
  {
    name: "a drag past a tie elsewhere",
    enters: ["a tie elsewhere", "to the last place"],
    build: (b: History): History => ({ ...b, picks: [2, 5, 5, 7], who: 0, stranger: false, to: 3 }),
  },
  {
    name: "a drag between a tied first pair",
    enters: ["the neighbours are tied", "a renumber that keeps some positions"],
    build: (b: History): History => ({ ...b, picks: [2, 2, 5], who: 2, stranger: false, to: 1 }),
  },
  {
    name: "the last list dragged to the top",
    enters: ["to the first place"],
    build: (b: History): History => ({ ...b, picks: [1, 2, 5, 7], who: 3, stranger: false, to: 0 }),
  },
  {
    name: "a drop in the list's own slot",
    enters: ["already in that slot"],
    build: (b: History): History => ({ ...b, picks: [2, 5, 7], who: 1, stranger: false, to: 1 }),
  },
  {
    name: "a list that isn't yours",
    enters: ["not one of your lists"],
    build: (b: History): History => ({ ...b, picks: [2, 5, 7], stranger: true, to: 0 }),
  },
  {
    name: "a drop past the end",
    enters: ["a slot past either end", "to the last place"],
    build: (b: History): History => ({ ...b, picks: [2, 5, 7], who: 0, stranger: false, to: 10 }),
  },
  {
    name: "a drop before the start",
    enters: ["a slot past either end", "to the first place"],
    build: (b: History): History => ({ ...b, picks: [2, 5, 7], who: 2, stranger: false, to: -2 }),
  },
];

const histories = {
  arbitrary: historyArb,
  states: STATES,
  runs: 200,
  fixedSeeds: [20261208],
  constructed,
};

// ---------------------------------------------------------------- laws

const ORDER = "the drop's order";
oracleProperty({
  id: "list-order/the-drops-order",
  law: {
    statement:
      "For every set of lists in position order (ties allowed) and every drag to a slot, once the moves are applied the dragged list's position is strictly after every list before its slot and strictly before every list after it, the other lists keep their order, and every position is a valid key.",
    authority:
      "src/list-order.ts listMoves (\"The positions that put list `id` at slot `to` among the *other* lists\"); applyMoves (\"`lists` with `moves`' positions written in\"). Decision by Charlie Gleason (GitHub superhighfives), 2026-12-08: a drag between tied lists is a bug on the iPhone, which follows this rule.",
    limits: "Up to eight lists, positions from a pool of keys the apps make; tied positions may show in either order.",
  },
  owns: ["src/list-order.ts"],
  histories,
  resolve,
  model: (plan) => model(plan),
  reached,
  driver,
  check: (plan, trace, expected) => orderVerdict(plan, trace, expected, ORDER) ?? pass,
  calibrations: [
    {
      name: "the drop not saved",
      law: ORDER,
      history: { constructed: "a drag between distinct neighbours" },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "moves"
            ? { ...o, value: [] }
            : o.checkpoint === "applied"
              ? { ...o, value: resolve({ picks: [2, 5, 7, 8], who: 0, stranger: false, to: 2 }).lists }
              : o,
        ),
    },
  ],
});

const FEWEST = "the fewest writes";
oracleProperty({
  id: "list-order/the-fewest-writes",
  law: {
    statement:
      "For every drag that moves a list, when its new neighbours aren't tied only the dragged list is written; when they are, every list ends with a position of its own; and every list written gets a position it didn't have.",
    authority:
      "src/list-order.ts listMoves (\"one new position between its new neighbours\", \"every list is numbered afresh in the new order, and only the ones whose position changes are returned\"). Decision by Charlie Gleason (GitHub superhighfives), 2026-12-08.",
    limits: "As for the drop's order.",
  },
  owns: ["src/list-order.ts"],
  histories,
  resolve,
  model: (plan) => model(plan),
  reached,
  driver,
  check: (plan, trace, expected) => {
    const { error, moves, applied } = observed(trace);
    if (error !== undefined) return violation("error", `threw: ${String(error)}`, FEWEST);
    if (expected.order === null) return pass;
    const unchanged = moves.find((m) => plan.lists.find((l) => l.id === m.id)?.position === m.position);
    if (unchanged) return violation("moves", `${unchanged.id} is written with the position it had`, FEWEST);
    if (!expected.tied) {
      return moves.length === 1 && moves[0]?.id === plan.id
        ? pass
        : violation("moves", `writes ${moves.map((m) => m.id).join(", ") || "nothing"}, not just ${plan.id}`, FEWEST);
    }
    const positions = applied.map((l) => l.position);
    return new Set(positions).size === positions.length
      ? pass
      : violation("applied", `lists still share a position: ${positions.join(", ")}`, FEWEST);
  },
  calibrations: [
    {
      name: "a neighbour written with its own position",
      law: FEWEST,
      history: { constructed: "a drag between distinct neighbours" },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "moves" ? { ...o, value: [...(o.value as Positioned[]), { id: "l1", position: "a1" }] } : o,
        ),
    },
  ],
});

const NOOP = "nothing to save";
oracleProperty({
  id: "list-order/nothing-to-save",
  law: {
    statement:
      "For every drag of a list to the slot it's already in, or of an id that isn't one of the lists, nothing is written; a slot past either end means the first or last place.",
    authority:
      "src/list-order.ts listMoves (\"Empty when it's already there\"); the web's drop and the iPhone's onMove both give a slot within the lists. Decision by Charlie Gleason (GitHub superhighfives), 2026-12-08.",
    limits: "Slots from two before the start to two past the end of eight lists.",
  },
  owns: ["src/list-order.ts"],
  histories,
  resolve,
  model: (plan) => model(plan),
  reached,
  driver,
  check: (plan, trace, expected) => {
    const { error, moves, applied } = observed(trace);
    if (error !== undefined) return violation("error", `threw: ${String(error)}`, NOOP);
    if (expected.order === null) {
      return moves.length === 0 ? pass : violation("moves", `writes ${moves.map((m) => m.id).join(", ")} for a no-op`, NOOP);
    }
    const mine = applied.find((l) => l.id === plan.id)?.position ?? "";
    const rest = applied.filter((l) => l.id !== plan.id).map((l) => l.position);
    if (plan.to < 0 && rest.some((p) => p <= mine)) return violation("applied", "a drop before the start isn't first", NOOP);
    if (plan.to >= plan.lists.length && rest.some((p) => p >= mine))
      return violation("applied", "a drop past the end isn't last", NOOP);
    return pass;
  },
  calibrations: [
    {
      name: "a drop in its own slot written anyway",
      law: NOOP,
      history: { constructed: "a drop in the list's own slot" },
      corrupt: (trace) =>
        trace.map((o) => (o.checkpoint === "moves" ? { ...o, value: [{ id: "l1", position: "a1V" }] } : o)),
    },
  ],
});

// ---------------------------------------------------------------- ⌥↑ / ⌥↓

const STEP = "one place up or down";
oracleProperty({
  id: "list-order/one-place-up-or-down",
  law: {
    statement:
      "For every set of lists and every ⌥↑ or ⌥↓ on one of them, the list moves one place up or down, as a drag to that slot would put it; nothing moves above the first list or below the last.",
    authority:
      "src/list-order.ts stepMoves (\"list `id` one place up or down. Empty past the first or last of your lists\"). Decision by Charlie Gleason (GitHub superhighfives), 2026-12-08.",
    limits: "As for the drop's order.",
  },
  owns: ["src/list-order.ts"],
  histories: {
    arbitrary: stepArb,
    states: ["a step up", "a step down", "a step past the first or last", "the neighbours are tied"],
    runs: 200,
    fixedSeeds: [20261208],
    constructed: [
      {
        name: "the middle list up",
        enters: ["a step up"],
        build: (b: StepHistory): StepHistory => ({ ...b, picks: [2, 5, 7], who: 1, stranger: false, up: true }),
      },
      {
        name: "the first list down",
        enters: ["a step down"],
        build: (b: StepHistory): StepHistory => ({ ...b, picks: [2, 5, 7], who: 0, stranger: false, up: false }),
      },
      {
        name: "the first list up",
        enters: ["a step past the first or last"],
        build: (b: StepHistory): StepHistory => ({ ...b, picks: [2, 5, 7], who: 0, stranger: false, up: true }),
      },
      {
        name: "the last list down",
        enters: ["a step past the first or last"],
        build: (b: StepHistory): StepHistory => ({ ...b, picks: [2, 5, 7], who: 2, stranger: false, up: false }),
      },
      {
        name: "the first list down past a tied pair",
        enters: ["a step down", "the neighbours are tied"],
        build: (b: StepHistory): StepHistory => ({ ...b, picks: [2, 5, 5], who: 0, stranger: false, up: false }),
      },
    ],
  },
  resolve: resolveStep,
  model: (plan) => model(plan),
  reached: (plan, _trace, expected) => {
    const from = plan.lists.findIndex((l) => l.id === plan.id);
    const states: string[] = [];
    if (from < 0) return states;
    if (plan.to < 0 || plan.to >= plan.lists.length) states.push("a step past the first or last");
    else states.push(plan.to < from ? "a step up" : "a step down");
    if (expected.tied) states.push("the neighbours are tied");
    return states;
  },
  driver,
  check: (plan, trace, expected) => {
    const verdict = orderVerdict(plan, trace, expected, STEP);
    if (verdict) return verdict;
    if (expected.order === null && observed(trace).moves.length > 0)
      return violation("moves", "a step past the first or last writes a position", STEP);
    return pass;
  },
  calibrations: [
    {
      name: "⌥↓ ignored",
      law: STEP,
      history: { constructed: "the first list down" },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "moves"
            ? { ...o, value: [] }
            : o.checkpoint === "applied"
              ? { ...o, value: listsOf([2, 5, 7]) }
              : o,
        ),
    },
  ],
});
