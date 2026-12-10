/**
 * When the nightly list sweep (src/api/src/lib/list-sweep.ts) runs for a user.
 * The sweep is called on every hourly tick (cron `0 * * * *`) and asks this
 * for each user's time zone.
 */

const HOUR_MS = 3_600_000;

/**
 * True on the first hourly tick of a new local day in `timezone`: the local
 * date now isn't the one an hour ago. That's the midnight hour (00:xx, or
 * 00:30 and 00:45 in zones offset by part of an hour), except where a
 * daylight-saving change happens at midnight. A day that skips midnight
 * (23:59 → 01:00) is swept at 01:00, and a day whose midnight repeats
 * (01:00 → 00:00) is swept once, at the first. No per-user last-run time
 * is needed.
 */
export function isSweepHour(timezone: string, now: Date): boolean {
  try {
    // The zone's calendar date (its default format).
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: timezone });
    return date.format(now) !== date.format(new Date(now.getTime() - HOUR_MS));
  } catch {
    // Invalid/unknown IANA identifier — never sweep this user rather than
    // guessing, so a bad timezone value can't silently demote todos at the
    // wrong time.
    return false;
  }
}
