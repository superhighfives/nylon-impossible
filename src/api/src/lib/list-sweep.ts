import { getSystemListId } from "@nylon-impossible/shared/queries";
import { isSweepHour } from "@nylon-impossible/shared/sweep-hour";
import { and, type Db, eq, lt, lte, todos, users } from "./db";
import { notifySync } from "./notify-sync";

type Bindings = { USER_SYNC: DurableObjectNamespace };

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

/**
 * The local midnight that started the current hour's day in `timezone`, as
 * an instant. Only meaningful on the sweep's tick (`isSweepHour`), where it's
 * `now` minus the local minutes and seconds past the hour: 00:00, or 01:00 on
 * a day whose midnight a daylight-saving change skipped, when the day
 * began. Anchoring to midnight rather than `now` keeps the sweep's cutoffs
 * independent of when in the hour the cron fires (or a retry re-runs) —
 * half-hour-offset zones are swept at 00:30 local, not 00:00.
 */
export function localMidnight(timezone: string, now: Date): Date {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    minute: "numeric",
    second: "numeric",
  }).formatToParts(now);
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  const second = Number(parts.find((p) => p.type === "second")?.value ?? 0);
  return new Date(
    now.getTime() - (minute * 60 + second) * 1000 - now.getMilliseconds(),
  );
}

/**
 * Hourly aging sweep. For every user whose local day just began (the first
 * hourly tick of it, `isSweepHour`):
 *
 * - Today → This week: non-completed todos that entered Today at least 24
 *   hours before this midnight. So a todo moves at the first midnight that's
 *   24+ hours after it arrived — added 4am Tuesday or 8pm Tuesday, it stays
 *   through Wednesday and moves at the midnight ending Wednesday. Something
 *   added late in the day still gets a full day in Today.
 * - This week → Someday: non-completed todos that have sat in This week
 *   for 7+ days.
 *
 * Someday is terminal. Never touches completed todos, due dates, or custom
 * lists. Every list move stamps `listEnteredAt`, so moving a todo back into
 * Today restarts its 24 hours, and `updatedAt`, so delta sync sees it.
 *
 * When anything moved, the user's `last_sweep_*` columns record when and how
 * many went each way, for Today's overnight note (`GET /users/me`).
 */
export async function runListSweep(
  db: Db,
  env: Bindings,
  now: Date,
): Promise<void> {
  const allUsers = await db
    .select({ id: users.id, timezone: users.timezone })
    .from(users);

  const dueUsers = allUsers.filter((u) => isSweepHour(u.timezone, now));
  if (dueUsers.length === 0) return;

  const weekAgo = new Date(now.getTime() - WEEK_MS);

  for (const user of dueUsers) {
    const [todayListId, thisWeekListId] = await Promise.all([
      getSystemListId(db, user.id, "today"),
      getSystemListId(db, user.id, "thisWeek"),
    ]);
    if (!todayListId || !thisWeekListId) continue;

    const todayCutoff = new Date(
      localMidnight(user.timezone, now).getTime() - DAY_MS,
    );

    // `updatedAt` moves with the list so delta sync (`updatedAt > since`)
    // picks the move up on every client.
    const toThisWeek = await db
      .update(todos)
      .set({ listId: thisWeekListId, listEnteredAt: now, updatedAt: now })
      .where(
        and(
          eq(todos.userId, user.id),
          eq(todos.listId, todayListId),
          eq(todos.completed, false),
          lte(todos.listEnteredAt, todayCutoff),
        ),
      )
      .returning({ id: todos.id });

    let movedToSomeday = 0;
    const somedayListId = await getSystemListId(db, user.id, "someday");
    if (somedayListId) {
      const toSomeday = await db
        .update(todos)
        .set({ listId: somedayListId, listEnteredAt: now, updatedAt: now })
        .where(
          and(
            eq(todos.userId, user.id),
            eq(todos.listId, thisWeekListId),
            eq(todos.completed, false),
            lt(todos.listEnteredAt, weekAgo),
          ),
        )
        .returning({ id: todos.id });
      movedToSomeday = toSomeday.length;
    }

    // Today's overnight note reads these. A sweep that moved nothing keeps
    // the previous record, so the note always describes the last real move.
    // The Today → This week rows are swept first, so a todo can't be counted
    // twice in one run (it entered This week `now`, well inside the week).
    const movedToThisWeek = toThisWeek.length;
    if (movedToThisWeek > 0 || movedToSomeday > 0) {
      await db
        .update(users)
        .set({
          lastSweepAt: now,
          lastSweepMovedToThisWeek: movedToThisWeek,
          lastSweepMovedToSomeday: movedToSomeday,
        })
        .where(eq(users.id, user.id));
    }

    // Best-effort — a user due for the sweep may have had nothing to demote,
    // but poking connected clients is cheap and never fails the sweep itself.
    await notifySync(env, user.id);
  }
}
