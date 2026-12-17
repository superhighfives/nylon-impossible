/**
 * Pure helpers behind the phone layout: page order, row meta formatting,
 * composer submission planning, and Done-history grouping. Kept free of React
 * so they're cheap to unit test (see `__tests__/model.test.ts`).
 */
import {
  BOARD_TIME_KINDS,
  type BoardTimeKind,
  type BoardView,
  countWords,
  type DueLabel,
  dayKeyIn,
  daysBetweenKeys,
  daysUntil,
  dueLabel,
  duePhrase,
  formatDueDay as formatDay,
  parseTodoDate,
  repeatLabel,
} from "@nylon-impossible/shared";
import {
  type SweepList,
  sweepMoveAt,
  sweepMoveText,
} from "@nylon-impossible/shared/sweep-move";
import { byPosition } from "@/lib/dragOrder";
import {
  getFetchedPreviewTitle,
  isPlaceholderTitle,
  placeholderTitleForUrl,
  stripLinkedUrlsFromTitle,
} from "@/lib/url-display";
import type { SerializedList, TodoWithUrls } from "@/types/database";

/**
 * The pages the switcher pages between, in swipe order. The first four are
 * its tabs; Done is the round check beside the avatar, and the last page.
 */
export const PAGES = [
  { key: "today", label: "Today" },
  { key: "thisWeek", label: "This week" },
  { key: "someday", label: "Someday" },
  { key: "lists", label: "Lists" },
  { key: "done", label: "Done" },
] as const;

/** Done's page index: the last one. */
export const DONE_PAGE = PAGES.length - 1;

export type PageKey = (typeof PAGES)[number]["key"];

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** "1 word", "42 words", "1,240 words": in full, grouped for the locale. */
export function wordCountLabel(words: number): string {
  return `${words.toLocaleString()} ${words === 1 ? "word" : "words"}`;
}

// The due and repeat labels live in shared.
export { type DueLabel, daysUntil, dueLabel, repeatLabel };

/**
 * The title a row shows. A todo captured as a bare link reads as the fetched
 * page title (or "Check {domain}" until it arrives) instead of the raw URL,
 * and a URL that's attached as a link isn't repeated inside the title — the
 * meta line and the detail's link card carry it.
 */
export function displayTitle(todo: TodoWithUrls): string {
  const urls = todo.urls;
  const only = urls.length === 1 ? urls[0] : undefined;
  if (only && isPlaceholderTitle(todo.title, only.url)) {
    return (
      (only.showPreview ? getFetchedPreviewTitle(only) : null) ??
      placeholderTitleForUrl(only.url)
    );
  }
  return stripLinkedUrlsFromTitle(todo.title, urls) || todo.title;
}

/** "visitlisboa.com" from "https://www.visitlisboa.com/tram-28". */
export function linkDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export type MetaPart =
  | { kind: "pin"; text: string }
  | { kind: "due"; text: string; overdue: boolean; today: boolean }
  | { kind: "repeat"; text: string }
  | { kind: "subtasks"; text: string }
  | { kind: "notes"; text: string }
  /** When the sweep moves it to the next list: "Moves tonight". */
  | { kind: "moves"; text: string }
  | {
      kind: "link";
      /** The first link's domain. */
      text: string;
      href: string;
      /** How many more links there are: "visitlisboa.com +2". */
      more: number;
      fetching?: boolean;
    };

/**
 * The meta line under a row's title, in spec order, showing only what's set:
 * Pinned, due, repeat, subtasks n/m, the notes glyph and their length ("42
 * words"), the first link's domain (and how many more links there are),
 * then, in Today and This week, when the sweep moves it on ("Moves
 * tonight"). `sweep.timeZone` is the user's setting, which the sweep uses.
 */
export function rowMeta(
  todo: TodoWithUrls,
  subtasks: TodoWithUrls[],
  now: Date,
  timeZone: string,
  sweep?: { list: SweepList; timeZone: string },
): MetaPart[] {
  const parts: MetaPart[] = [];
  if (todo.pinned) parts.push({ kind: "pin", text: "Pinned" });
  if (todo.dueDate) {
    const due = dueLabel(todo.dueDate, now, timeZone);
    parts.push({
      kind: "due",
      text: due.text,
      overdue: due.overdue,
      today: daysUntil(todo.dueDate, now, timeZone) === 0,
    });
  }
  if (todo.recurrence) {
    parts.push({ kind: "repeat", text: repeatLabel(todo.recurrence) });
  }
  if (subtasks.length > 0) {
    const done = subtasks.filter((s) => s.completed).length;
    parts.push({ kind: "subtasks", text: `${done}/${subtasks.length}` });
  }
  const words = countWords(todo.notes);
  if (words > 0) parts.push({ kind: "notes", text: wordCountLabel(words) });
  const firstLink = [...todo.urls].sort(byPosition)[0];
  if (firstLink) {
    parts.push({
      kind: "link",
      text: linkDomain(firstLink.url),
      href: firstLink.url,
      more: todo.urls.length - 1,
      fetching: firstLink.fetchStatus === "pending",
    });
  }
  // The sweep never moves a done todo.
  if (sweep && !todo.completed) {
    const moveAt = sweepMoveAt(sweep.list, todo.listEnteredAt, sweep.timeZone);
    const text = sweepMoveText(sweep.list, moveAt, now, sweep.timeZone);
    if (text) parts.push({ kind: "moves", text });
  }
  return parts;
}

/** A plain-text reading of the meta line, for the row's accessible name. */
export function metaSummary(parts: MetaPart[]): string {
  return parts
    .map((p) => {
      switch (p.kind) {
        case "due":
          return duePhrase(p);
        case "repeat":
          return `Repeats ${p.text.toLowerCase()}`;
        case "subtasks":
          return `${p.text} subtasks`;
        case "notes":
          return `Notes, ${p.text}`;
        case "link":
          return p.more > 0
            ? `Link to ${p.text} and ${p.more} more`
            : `Link to ${p.text}`;
        default:
          return p.text;
      }
    })
    .join(", ");
}

export interface PlannedTodo {
  /** Text for smart-create, date words removed when a date parsed. */
  text: string;
  /** The parsed due day, or null. */
  dueDay: Date | null;
  /** The line as typed, handed back to the composer if it fails to save. */
  line: string;
}

/**
 * What a composer submit creates. Every non-empty line is its own todo, so a
 * pasted list adds one todo per line; each line runs the typed-date parser
 * unless the "Due …" chip was dismissed (`keepDateWords`), in which case the
 * words stay as typed. A single overlong line is passed through whole —
 * smart-create's `splitTodoText` spills it into notes.
 */
export function planSubmit(
  draft: string,
  options: { keepDateWords: boolean; now: Date; timeZone: string },
): PlannedTodo[] {
  return draft
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      if (options.keepDateWords) return { text: line, dueDay: null, line };
      const parsed = parseTodoDate(line, {
        now: options.now,
        timeZone: options.timeZone,
      });
      return parsed.dueDay
        ? { text: parsed.title, dueDay: parsed.dueDay, line }
        : { text: line, dueDay: null, line };
    });
}

/** The due day the composer's chip shows: the first line's parse. */
export function draftDueDay(
  draft: string,
  options: { now: Date; timeZone: string },
): Date | null {
  const firstLine = draft.split("\n")[0]?.trim() ?? "";
  if (!firstLine) return null;
  return parseTodoDate(firstLine, options).dueDay;
}

/**
 * Label after "Due" on the composer chip: "Today", "Fri", "Oct 30",
 * "Jan 5, 2027". The row's `dueLabel`, except a past day reads as its date.
 */
export function dueChipText(dueDay: Date, now: Date, timeZone: string): string {
  if (daysUntil(dueDay, now, timeZone) >= 0) {
    return dueLabel(dueDay, now, timeZone).text;
  }
  return formatDay(dueDay, { month: "short", day: "numeric" });
}

/** Top-level todos still open in a list: pinned first, then by position. */
export function openRows(
  todos: TodoWithUrls[],
  listId: string,
  hidden: ReadonlySet<string>,
): TodoWithUrls[] {
  return todos
    .filter(
      (t) =>
        t.listId === listId &&
        t.parentId == null &&
        !t.completed &&
        !hidden.has(t.id),
    )
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return byPosition(a, b);
    });
}

export interface DoneGroup {
  label: string;
  items: TodoWithUrls[];
}

/** Done todos grouped by the day they were finished, newest first. */
export function groupDoneByDay(
  todos: TodoWithUrls[],
  now: Date,
  timeZone: string,
): DoneGroup[] {
  const done = todos
    .filter((t) => t.parentId == null && t.completed)
    .sort(
      (a, b) =>
        new Date(b.completedAt ?? b.updatedAt).getTime() -
        new Date(a.completedAt ?? a.updatedAt).getTime(),
    );
  const today = dayKeyIn(now, timeZone);
  const groups: DoneGroup[] = [];
  const byKey = new Map<string, DoneGroup>();
  for (const todo of done) {
    const at = new Date(todo.completedAt ?? todo.updatedAt);
    const key = dayKeyIn(at, timeZone);
    let group = byKey.get(key);
    if (!group) {
      const diff = daysBetweenKeys(key, today);
      const label =
        diff === 0
          ? "Today"
          : diff === 1
            ? "Yesterday"
            : at.toLocaleDateString("en-US", {
                weekday: "long",
                month: "long",
                day: "numeric",
                timeZone,
              });
      group = { label, items: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.items.push(todo);
  }
  return groups;
}

/** The subline under a page's masthead title. */
export function mastheadSubline(
  page: PageKey,
  count: number,
  now: Date,
  timeZone: string,
): string {
  const fmt = (d: Date, o: Intl.DateTimeFormatOptions) =>
    d.toLocaleDateString("en-US", { ...o, timeZone });
  switch (page) {
    case "today":
      return `${fmt(now, { weekday: "long", month: "long", day: "numeric" })} · ${plural(count, "todo")}`;
    case "thisWeek": {
      const end = new Date(now.getTime() + 6 * 86_400_000);
      return `Through ${fmt(end, { weekday: "long", month: "long", day: "numeric" })} · ${plural(count, "todo")}`;
    }
    case "someday":
      return `Whenever you’re ready · ${plural(count, "todo")}`;
    case "lists":
      return `${plural(count, "list")} · never age`;
    case "done":
      return "Finished todos, by day";
  }
}

/** System lists by kind, and the user's own lists in order. */
export function splitLists(lists: SerializedList[] | undefined): {
  byKind: Partial<Record<BoardTimeKind, SerializedList>>;
  collections: SerializedList[];
} {
  const byKind: Partial<Record<BoardTimeKind, SerializedList>> = {};
  const collections: SerializedList[] = [];
  for (const list of lists ?? []) {
    if (list.systemKind) byKind[list.systemKind] = list;
    else collections.push(list);
  }
  collections.sort(byPosition);
  return { byKind, collections };
}

/**
 * A view's identity once lists are known: "today", "thisWeek", "someday",
 * "lists", "list:<id>" or "todo:<id>". `/` is Today, and `/list/<id>` of a
 * time list is that time list, so two URLs for the same place compare equal.
 */
export function boardViewKey(
  view: BoardView | null | undefined,
  lists: SerializedList[] | undefined,
): string {
  if (!view) return "today";
  if (view.kind === "todo") return `todo:${view.id}`;
  if (view.kind !== "list") return view.kind;
  const kind = lists?.find((l) => l.id === view.id)?.systemKind;
  return kind ?? `list:${view.id}`;
}

/** The view that shows a list: a time list's own, else `/list/:id`. */
export function viewForList(
  listId: string,
  lists: SerializedList[] | undefined,
): BoardView {
  const kind = lists?.find((l) => l.id === listId)?.systemKind;
  return kind ? { kind } : { kind: "list", id: listId };
}

/** The view for a `boardViewKey`, or null for a key that names no view. */
export function viewForKey(key: string): BoardView | null {
  if (key.startsWith("list:")) return { kind: "list", id: key.slice(5) };
  if (key === "lists") return { kind: "lists" };
  const kind = BOARD_TIME_KINDS.find((k) => k === key);
  return kind ? { kind } : null;
}

const DAY_MS = 86_400_000;

/** Midnight UTC of the day `offset` days from today in `timeZone`. */
export function dayFromToday(
  now: Date,
  timeZone: string,
  offset: number,
): Date {
  const today = new Date(`${dayKeyIn(now, timeZone)}T00:00:00.000Z`);
  return new Date(today.getTime() + offset * DAY_MS);
}

/** Days until the next `weekday` (0–6), never 0: today's weekday means next week. */
export function daysToWeekday(
  now: Date,
  timeZone: string,
  weekday: number,
): number {
  const today = dayFromToday(now, timeZone, 0).getUTCDay();
  const diff = (weekday - today + 7) % 7;
  return diff === 0 ? 7 : diff;
}

/**
 * One of the Due choices: a quick day, Pick a date… (which opens the
 * calendar), or No date (which clears it).
 */
export type DueChoice =
  | { kind: "day"; label: string; day: Date }
  | { kind: "pick"; label: "Pick a date…" }
  | { kind: "clear"; label: "No date" };

/**
 * Every Due choice list (the wide menu's Due view and the detail's Due, in
 * both variants) in the iPhone's order: Today, Tomorrow, Friday, Next week,
 * Pick a date…, then No date only when a date is set, after a divider.
 */
export function dueChoices(
  now: Date,
  timeZone: string,
  hasDue: boolean,
): DueChoice[] {
  const day = (label: string, offset: number): DueChoice => ({
    kind: "day",
    label,
    day: dayFromToday(now, timeZone, offset),
  });
  return [
    day("Today", 0),
    day("Tomorrow", 1),
    day("Friday", daysToWeekday(now, timeZone, 5)),
    day("Next week", daysToWeekday(now, timeZone, 1)),
    { kind: "pick", label: "Pick a date…" },
    ...(hasDue ? [{ kind: "clear", label: "No date" } as const] : []),
  ];
}

/**
 * The muted line under a wide column's title. Counts live in the sidebar, so
 * unlike the phone masthead it's only the horizon: "Sunday, October 18",
 * "Through Saturday, October 24", "Whenever you’re ready", "List · never
 * ages".
 */
export function columnSubline(
  kind: BoardTimeKind | null,
  now: Date,
  timeZone: string,
): string {
  const fmt = (d: Date) =>
    d.toLocaleDateString("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
      timeZone,
    });
  switch (kind) {
    case "today":
      return fmt(now);
    case "thisWeek":
      return `Through ${fmt(new Date(now.getTime() + 6 * DAY_MS))}`;
    case "someday":
      return "Whenever you’re ready";
    default:
      return "List · never ages";
  }
}
