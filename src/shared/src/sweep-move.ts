/**
 * When the list sweep (src/api/src/lib/list-sweep.ts) will move a todo to
 * the next list, and what its row's meta line says about it: "Moves
 * tomorrow" and "Moves tonight" in This week, "Moves in under 12 hours" down
 * to "Moves in under 1 hour" in Today.
 *
 * The sweep runs on every hourly cron tick (`0 * * * *`, a whole UTC hour)
 * and acts on a user's first tick of a new local day (`isSweepHour`). Then:
 *
 * - Today → This week: entered Today at least 24 hours before the local
 *   midnight that began the day (`localMidnight`).
 * - This week → Someday: entered This week more than 7 days before the tick.
 *
 * Both read `listEnteredAt` and the user's time zone setting, so the rows
 * must use that zone too, not the device's. An unknown zone is never swept,
 * so it never says anything.
 *
 * The web and the iPhone (SweepMove.swift) both check this against
 * sweep-move-fixtures.json, and the API's list-sweep test runs the sweep at
 * `sweepMoveAt` to prove it moves the todo then and not a tick before.
 */

import { daysBetweenKeys } from "./due-date";

/** The two lists the sweep moves todos out of. */
export type SweepList = "today" | "thisWeek";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
/** Today's steps, in hours left: "Moves in under 1 hour" first. */
const TODAY_STEPS_HOURS = [1, 3, 6, 12] as const;

const formats = new Map<string, Intl.DateTimeFormat | null>();

/** The local calendar day ("2026-12-17") and minute past the hour, or null for an unknown zone. */
function local(
  timeZone: string,
  at: number,
): { day: string; minute: number } | null {
  let format = formats.get(timeZone);
  if (format === undefined) {
    try {
      format = new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      });
    } catch {
      format = null;
    }
    formats.set(timeZone, format);
  }
  if (!format) return null;
  const parts = format.formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return {
    day: `${part("year")}-${part("month")}-${part("day")}`,
    minute: Number(part("minute")),
  };
}

/**
 * If the whole UTC hour `hour` is the sweep's tick in `timeZone` (its local
 * day differs from an hour before), the instant that local day began:
 * `hour` less its minutes past local midnight. Otherwise null.
 */
function dayStartAtTick(timeZone: string, hour: number): number | null {
  const here = local(timeZone, hour);
  const before = local(timeZone, hour - HOUR_MS);
  if (!here || !before || here.day === before.day) return null;
  return hour - here.minute * MINUTE_MS;
}

/**
 * The sweep tick that will move the todo out of `list`, or null: for any
 * other list, with no (or an unreadable) entry time, or an unknown zone.
 * The cron may fire a few seconds after the hour; this is the hour itself.
 */
export function sweepMoveAt(
  list: SweepList | null | undefined,
  listEnteredAt: string | Date | null | undefined,
  timeZone: string,
): Date | null {
  if ((list !== "today" && list !== "thisWeek") || !listEnteredAt) return null;
  const entered = new Date(listEnteredAt).getTime();
  if (Number.isNaN(entered)) return null;
  // No tick before these can move it: Today's midnight is at or before its
  // tick, and This week's 7 days are strict.
  let hour =
    list === "today"
      ? Math.ceil((entered + DAY_MS) / HOUR_MS) * HOUR_MS
      : Math.floor((entered + WEEK_MS) / HOUR_MS) * HOUR_MS + HOUR_MS;
  // Three days of hours: Today's 24 hours can need two ticks past them.
  for (let i = 0; i < 72; i++, hour += HOUR_MS) {
    const dayStart = dayStartAtTick(timeZone, hour);
    if (dayStart === null) continue;
    if (list === "thisWeek" || entered <= dayStart - DAY_MS) {
      return new Date(hour);
    }
  }
  return null;
}

/**
 * The meta line's item for a todo the sweep moves at `moveAt`, or null. This
 * week, by the user's local days: "Moves tomorrow" on the day before the
 * night it moves, "Moves tonight" on that day. Today, by the time left:
 * "Moves in under 12 hours" from 12 hours before, then 6, 3 and 1. Nothing
 * once `moveAt` has passed.
 */
export function sweepMoveText(
  list: SweepList | null | undefined,
  moveAt: Date | null,
  now: Date,
  timeZone: string,
): string | null {
  if (!moveAt) return null;
  const left = moveAt.getTime() - now.getTime();
  if (!(left > 0)) return null;
  if (list === "today") {
    const hours = TODAY_STEPS_HOURS.find((h) => left <= h * HOUR_MS);
    if (hours === undefined) return null;
    return `Moves in under ${hours} ${hours === 1 ? "hour" : "hours"}`;
  }
  if (list !== "thisWeek") return null;
  const today = local(timeZone, now.getTime());
  const moveDay = local(timeZone, moveAt.getTime());
  if (!today || !moveDay) return null;
  const days = daysBetweenKeys(today.day, moveDay.day);
  // 0 is the hour after midnight where the tick comes later (00:30 in a
  // half-hour zone): still tonight's move.
  if (days <= 1) return "Moves tonight";
  if (days === 2) return "Moves tomorrow";
  return null;
}

/**
 * Every instant at which `sweepMoveText` changes, in order, ending at
 * `moveAt`: so a row can update on its own at the next one. Empty when
 * there's nothing to show.
 */
export function sweepMoveSteps(
  list: SweepList | null | undefined,
  moveAt: Date | null,
  timeZone: string,
): Date[] {
  if (!moveAt) return [];
  const end = moveAt.getTime();
  if (list === "today") {
    return [
      ...TODAY_STEPS_HOURS.map((h) => end - h * HOUR_MS).reverse(),
      end,
    ].map((t) => new Date(t));
  }
  if (list !== "thisWeek") return [];
  // The starts of the two local days before the move's: walk back through
  // the earlier ticks.
  const starts: number[] = [];
  for (
    let hour = end - HOUR_MS, i = 0;
    starts.length < 2 && i < 72;
    hour -= HOUR_MS, i++
  ) {
    const dayStart = dayStartAtTick(timeZone, hour);
    if (dayStart !== null) starts.unshift(dayStart);
  }
  return [...starts, end].map((t) => new Date(t));
}
