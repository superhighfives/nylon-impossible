import {
  type SweepList,
  sweepMoveAt,
  sweepMoveSteps,
} from "@nylon-impossible/shared/sweep-move";
import { useEffect, useState } from "react";
import type { TodoWithUrls } from "@/types/database";

/** setTimeout's longest delay; a later step waits for a re-render. */
const MAX_DELAY_MS = 2 ** 31 - 1;

/**
 * Re-renders at the next instant a Today or This week row's "Moves …" item
 * changes (`sweepMoveSteps`), so "Moves tomorrow" turns into "Moves tonight"
 * and "Moves in under 3 hours" into "under 1 hour" with the page left open.
 * One timer for the board, at the soonest step of any open todo.
 * Client-only; no-op during SSR.
 */
export function useSweepMoveTick(
  todos: TodoWithUrls[],
  lists: Partial<Record<SweepList, string>>,
  timeZone: string,
): void {
  const [tick, setTick] = useState(0);
  const { today, thisWeek } = lists;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `tick` reschedules after each step
  useEffect(() => {
    const now = Date.now();
    let next = Number.POSITIVE_INFINITY;
    for (const todo of todos) {
      if (todo.parentId != null || todo.completed) continue;
      let list: SweepList;
      if (todo.listId === today) list = "today";
      else if (todo.listId === thisWeek) list = "thisWeek";
      else continue;
      const moveAt = sweepMoveAt(list, todo.listEnteredAt, timeZone);
      for (const step of sweepMoveSteps(list, moveAt, timeZone)) {
        if (step.getTime() > now) {
          next = Math.min(next, step.getTime());
          break;
        }
      }
    }
    if (next === Number.POSITIVE_INFINITY) return;
    // +1s so it fires just past the step, never a hair before it.
    const timer = setTimeout(
      () => setTick((t) => t + 1),
      Math.min(next - now + 1000, MAX_DELAY_MS),
    );
    return () => clearTimeout(timer);
  }, [todos, today, thisWeek, timeZone, tick]);
}
