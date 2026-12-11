/**
 * How far a This week todo's title has faded towards `inkMuted`, from 0
 * (full `ink`) to 1 (`inkMuted`), by how long it has been in This week.
 *
 * The list sweep (src/api/src/lib/list-sweep.ts) moves a todo to Someday at
 * the first local midnight after 7 days in This week. The title stays full
 * `ink` for 2 days, then fades evenly over the last 5, so it is at
 * `inkMuted` by the night before the sweep moves it. It reads
 * `listEnteredAt`, as the sweep does, so a todo moved back into This week
 * starts again at 0.
 *
 * The web and the iPhone (SweepFade.swift) both check this against
 * sweep-fade-fixtures.json.
 */

const DAY_MS = 86_400_000;
/** Full `ink` for this long after the todo enters This week. */
export const FADE_HOLD_MS = 2 * DAY_MS;
/** When the sweep can move it: `inkMuted` from here on. */
export const FADE_END_MS = 7 * DAY_MS;

export function sweepFade(
  listEnteredAt: string | Date | null | undefined,
  now: Date,
): number {
  if (!listEnteredAt) return 0;
  const age = now.getTime() - new Date(listEnteredAt).getTime();
  // An unreadable date, or a clock behind the server's: not faded.
  if (!(age > FADE_HOLD_MS)) return 0;
  return Math.min(1, (age - FADE_HOLD_MS) / (FADE_END_MS - FADE_HOLD_MS));
}
