/**
 * This oracle owns the choice a device makes when a sync brings the server's
 * copy of a todo: `takesServerCopy(local, remote)` says whether it replaces
 * its own copy with the server's. It owns `src/sync-merge.ts`.
 *
 * ```ts
 * takesServerCopy({ updatedAt: 12:00:05.300, synced: true }, { updatedAt: 12:00:06 })   // → true: a later second
 * takesServerCopy({ updatedAt: 12:00:05.900, synced: true }, { updatedAt: 12:00:05 })   // → true: the server's copy of that second
 * takesServerCopy({ updatedAt: 12:00:05.900, synced: false }, { updatedAt: 12:00:05 })  // → false: its own edit is on the way
 * ```
 *
 * Why does it matter? The server stores times in whole seconds, and an edit
 * wins there when it's from the stored second or later. Two devices that edit
 * one todo in the same second both win on arrival, so the server keeps the
 * edit it got last. A device that compared its own milliseconds with the
 * server's whole second never took that copy, and showed its own edit for
 * good while the server and the web showed the other.
 *
 * Two parts decide every answer. The server's copy is whatever the server
 * stored: the edit it got last, unless that edit is from an earlier second
 * than the one stored. A device's edit is pending until a sync sends it;
 * one made while a sync is on its way stays pending for the next.
 *
 * For every two edits to one todo on two devices, at any times (the same
 * second included), in either order of reaching the server, and with or
 * without a further edit made while a sync is on its way, once every device
 * has synced, each device holds the copy the server stored (decision by
 * Charlie Gleason, GitHub superhighfives, 2026-12-09: converge on the
 * server's copy). When the newest edit is in a later second than every other,
 * the server and every device end with it (last write wins; same decision).
 * Every edit a device makes reaches the server, unless before it's sent the
 * device pulls a copy from a later second (same decision).
 *
 * The model is the server and two devices as the sync works: each sync sends
 * the device's pending edit, the server applies it by the whole-second rule,
 * and the response brings the server's copy, which the device keeps or not by
 * `takesServerCopy`. A device that keeps its own copy marks it synced only
 * when it's still the edit it sent (SyncService+Apply.swift). The histories
 * choose two edit times within three seconds, which device syncs first, and
 * an optional third edit made during a device's first sync; then the devices
 * sync in turn until everything has been sent and pulled. Constructed
 * histories reach the same second with the newer edit first, different
 * seconds, an edit in flight in the server copy's second, and one in a later
 * second than it.
 *
 * Limits: the server here is the model's; the real handler's rule (an edit
 * from the stored second or later wins) is held by src/api's sync tests. One
 * todo, two devices, and no deletes. An edit made during a sync is later than
 * the one it sent, by a millisecond at least: the iPhone tells its sent copy
 * by its time. The iPhone's `SyncMerge.swift` is held
 * to this rule by `sync-merge-fixtures.json`, not by this oracle.
 */
import fc from "fast-check";
import {
  type Observation,
  oracleProperty,
  pass,
  type Verdict,
  violation,
} from "@tanstack/oracles";
import { takesServerCopy } from "../src/sync-merge";

const BASE = Date.UTC(2026, 11, 9, 12, 0, 0);
const second = (ms: number) => Math.floor(ms / 1000);

type DeviceName = "A" | "B";

interface History {
  /** Milliseconds after BASE that each device edits. */
  a: number;
  b: number;
  /** Which device syncs first. */
  first: DeviceName;
  /** A further edit, made while that device's first sync is on its way. */
  inFlight: { device: DeviceName; after: number } | null;
}

const historyArb: fc.Arbitrary<History> = fc.record({
  a: fc.integer({ min: 0, max: 2999 }),
  b: fc.integer({ min: 0, max: 2999 }),
  first: fc.constantFrom<DeviceName>("A", "B"),
  inFlight: fc.option(
    fc.record({ device: fc.constantFrom<DeviceName>("A", "B"), after: fc.integer({ min: 1, max: 1500 }) }),
    { nil: null },
  ),
});

/** An edit: which one it is, and when. */
interface Edit {
  name: string;
  at: number;
}

function edits(h: History): Edit[] {
  const list = [
    { name: "A", at: BASE + h.a },
    { name: "B", at: BASE + h.b },
  ];
  if (h.inFlight) {
    const own = h.inFlight.device === "A" ? h.a : h.b;
    list.push({ name: `${h.inFlight.device} again`, at: BASE + own + h.inFlight.after });
  }
  return list;
}

// ---------------------------------------------------------------- the simulated sync

interface Copy {
  value: string;
  updatedAt: number;
  synced: boolean;
}

/**
 * Runs the history: A and B edit, then sync in turn, first device first,
 * five times. Observes what the server received, each copy pulled while an
 * edit was pending, and where everyone ends.
 */
function run(h: History, observe: (checkpoint: string, value: unknown) => void) {
  const seed = BASE - 60_000;
  let server = { value: "seed", updatedAt: seed };
  const received: string[] = [];
  const devices: Record<DeviceName, Copy> = {
    A: { value: "A", updatedAt: BASE + h.a, synced: false },
    B: { value: "B", updatedAt: BASE + h.b, synced: false },
  };
  const other: DeviceName = h.first === "A" ? "B" : "A";
  const order: DeviceName[] = [h.first, other, h.first, other, h.first];
  let inFlightDone = false;
  for (const name of order) {
    const device = devices[name];
    const sent = device.synced ? null : { value: device.value, updatedAt: device.updatedAt };
    if (sent) {
      received.push(sent.value);
      // The server: an edit from the stored second or later wins, stored in whole seconds.
      if (second(sent.updatedAt) >= second(server.updatedAt))
        server = { value: sent.value, updatedAt: second(sent.updatedAt) * 1000 };
    }
    if (h.inFlight && !inFlightDone && h.inFlight.device === name) {
      inFlightDone = true;
      device.value = `${name} again`;
      device.updatedAt = (name === "A" ? BASE + h.a : BASE + h.b) + h.inFlight.after;
      device.synced = false;
    }
    // A pull before the device's edit is sent: an edit made during this request.
    if (!device.synced && sent?.value !== device.value)
      observe("pulled while pending", { edit: device.value, at: device.updatedAt, server: server.updatedAt });
    const taken = takesServerCopy(
      { updatedAt: new Date(device.updatedAt), synced: device.synced },
      { updatedAt: new Date(server.updatedAt) },
    );
    if (taken) devices[name] = { value: server.value, updatedAt: server.updatedAt, synced: true };
    else if (sent && device.updatedAt === sent.updatedAt) device.synced = true;
  }
  observe("received", received);
  observe("server", server.value);
  observe("A", devices.A.value);
  observe("B", devices.B.value);
}

const value = (trace: ReadonlyArray<Observation>, checkpoint: string) =>
  trace.find((o) => o.checkpoint === checkpoint)?.value;

function crashed(trace: ReadonlyArray<Observation>, law: string): Verdict | undefined {
  const error = value(trace, "error");
  return error === undefined ? undefined : violation(law, `takesServerCopy threw: ${String(error)}`);
}

const driver = (h: History, observe: (checkpoint: string, value: unknown) => void) => {
  try {
    run(h, observe);
  } catch (error) {
    observe("error", String(error));
  }
};

// ---------------------------------------------------------------- histories

const STATES = [
  "the newer edit reaches the server first, in the same second",
  "edits in different seconds",
  "an edit in flight in the server copy's second",
  "an edit in flight in a later second than the server's copy",
] as const;

function reached(h: History): string[] {
  const states: string[] = [];
  const [first, later] = h.first === "A" ? [h.a, h.b] : [h.b, h.a];
  if (second(first) === second(later) && first > later) states.push(STATES[0]);
  if (second(h.a) !== second(h.b)) states.push(STATES[1]);
  if (h.inFlight) {
    const own = h.inFlight.device === "A" ? h.a : h.b;
    const at = own + h.inFlight.after;
    // On the first device's first sync, the server holds that device's own edit.
    if (h.inFlight.device === h.first) {
      if (second(at) === second(own)) states.push(STATES[2]);
      else states.push(STATES[3]);
    }
  }
  return states;
}

const constructed = [
  {
    name: "the newer edit first, in one second",
    enters: [STATES[0]],
    build: (b: History): History => ({ ...b, a: 900, b: 200, first: "A", inFlight: null }),
  },
  {
    name: "a second apart, the newer first",
    enters: [STATES[1]],
    build: (b: History): History => ({ ...b, a: 1900, b: 200, first: "A", inFlight: null }),
  },
  {
    name: "an edit in flight in the same second",
    enters: [STATES[2]],
    build: (b: History): History => ({ ...b, a: 300, b: 2500, first: "A", inFlight: { device: "A", after: 400 } }),
  },
  {
    name: "an edit in flight a second later",
    enters: [STATES[3]],
    build: (b: History): History => ({ ...b, a: 300, b: 100, first: "A", inFlight: { device: "A", after: 1200 } }),
  },
];

const histories = {
  arbitrary: historyArb,
  states: [...STATES],
  runs: 200,
  fixedSeeds: [20261209],
  constructed,
};

// ---------------------------------------------------------------- law 1: converge

const CONVERGE = "every device holds the server's copy";
oracleProperty({
  id: "sync-merge/every-device-holds-the-servers-copy",
  law: {
    statement:
      "For every two edits to one todo on two devices, at any times (the same second included), in either order of reaching the server, with or without an edit made while a sync is on its way, once every device has synced each device holds the copy the server stored.",
    authority:
      "Decision by Charlie Gleason (GitHub superhighfives), 2026-12-09: same-second edits converge on the server's copy.",
    limits: "One todo, two devices, edits within three seconds, no deletes; the server is the model's.",
  },
  owns: ["src/sync-merge.ts#takesServerCopy"],
  histories,
  model: () => null,
  reached,
  driver,
  check: (_h, trace) => {
    const server = value(trace, "server");
    const disagree = (["A", "B"] as const).filter((d) => value(trace, d) !== server);
    return (
      crashed(trace, CONVERGE) ??
      (disagree.length > 0
        ? violation(
            CONVERGE,
            `the server holds ${JSON.stringify(server)} but ${disagree.map((d) => `${d} shows ${JSON.stringify(value(trace, d))}`).join(", ")}`,
          )
        : pass)
    );
  },
  calibrations: [
    {
      name: "A keeps its own edit",
      law: CONVERGE,
      history: { constructed: "a second apart, the newer first" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "A" ? { ...o, value: "an edit of its own" } : o)),
    },
  ],
});

// ---------------------------------------------------------------- law 2: a newer second wins

const NEWER = "an edit in a later second wins everywhere";
oracleProperty({
  id: "sync-merge/an-edit-in-a-later-second-wins-everywhere",
  law: {
    statement:
      "For every history whose newest edit is in a later second than every other, the server and every device end with that edit.",
    authority: "Last write wins (src/api handlers/sync.ts); decision by Charlie Gleason (GitHub superhighfives), 2026-12-09.",
    limits: "Edits in the same second as the newest are excluded: the server can't order them.",
  },
  owns: ["src/sync-merge.ts#takesServerCopy"],
  histories,
  model: (h) => {
    const list = edits(h);
    const newest = list.reduce((x, y) => (y.at > x.at ? y : x));
    return list.every((e) => e === newest || second(e.at) < second(newest.at)) ? newest.name : null;
  },
  reached,
  driver,
  check: (_h, trace, expected) => {
    if (expected === null) return crashed(trace, NEWER) ?? pass;
    const wrong = (["server", "A", "B"] as const).filter((who) => value(trace, who) !== expected);
    return (
      crashed(trace, NEWER) ??
      (wrong.length > 0
        ? violation(
            NEWER,
            `the newest edit is ${JSON.stringify(expected)}, but ${wrong.map((w) => `${w} holds ${JSON.stringify(value(trace, w))}`).join(", ")}`,
          )
        : pass)
    );
  },
  calibrations: [
    {
      name: "the server keeps the older second",
      law: NEWER,
      history: { constructed: "a second apart, the newer first" },
      corrupt: (trace) => trace.map((o) => (o.checkpoint === "server" ? { ...o, value: "B" } : o)),
    },
  ],
});

// ---------------------------------------------------------------- law 3: nothing dropped unseen

const SENT = "every edit reaches the server";
oracleProperty({
  id: "sync-merge/every-edit-reaches-the-server",
  law: {
    statement:
      "For every edit a device makes, the server receives it, unless before it's sent the device pulls a copy from a later second.",
    authority: "Decision by Charlie Gleason (GitHub superhighfives), 2026-12-09.",
    limits: "One todo, two devices, no deletes.",
  },
  owns: ["src/sync-merge.ts#takesServerCopy"],
  histories,
  model: (h) => edits(h),
  reached,
  driver,
  check: (_h, trace, expected) => {
    const received = (value(trace, "received") as string[] | undefined) ?? [];
    const pulls = trace
      .filter((o) => o.checkpoint === "pulled while pending")
      .map((o) => o.value as { edit: string; at: number; server: number });
    const lost = expected.filter(
      (e) =>
        !received.includes(e.name) &&
        !pulls.some((p) => p.edit === e.name && second(p.server) > second(e.at)),
    );
    return (
      crashed(trace, SENT) ??
      (lost.length > 0
        ? violation(SENT, `never sent: ${lost.map((e) => JSON.stringify(e.name)).join(", ")}`)
        : pass)
    );
  },
  calibrations: [
    {
      name: "the edit in flight never sent",
      law: SENT,
      history: { constructed: "an edit in flight in the same second" },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === "received" ? { ...o, value: (o.value as string[]).filter((v) => v !== "A again") } : o,
        ),
    },
  ],
});
