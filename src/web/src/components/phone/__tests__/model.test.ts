import { boardPath, boardUrl, parseBoardPath } from "@nylon-impossible/shared";
import { describe, expect, it } from "vitest";
import {
  boardViewKey,
  displayTitle,
  draftDueDay,
  dueChipText,
  dueChoices,
  dueLabel,
  groupDoneByDay,
  linkDomain,
  mastheadSubline,
  metaSummary,
  openRows,
  planSubmit,
  rowMeta,
  splitLists,
  viewForKey,
} from "../model";
import { dueIn, makeList, makeTodo, makeUrl, NOW, TZ } from "./fixtures";

describe("dueLabel", () => {
  it.each([
    [0, "Today", false],
    [1, "Tomorrow", false],
    [5, "Fri", false],
    [12, "Oct 30", false],
    [-1, "1 day overdue", true],
    [-3, "3 days overdue", true],
  ])("%i days → %s", (n, text, overdue) => {
    expect(dueLabel(dueIn(n), NOW, TZ)).toEqual({ text, overdue });
  });

  it("counts days in the user's zone, not UTC", () => {
    // 01:00 UTC on the 19th is still the 18th in Los Angeles.
    const lateEvening = new Date("2026-10-19T01:00:00.000Z");
    expect(dueLabel(dueIn(0), lateEvening, TZ).text).toBe("Today");
  });

  // Mirrored in the Apple app's TodoMetaTests.newYear: Monday 28 Dec 2026.
  const LATE_DECEMBER = new Date("2026-12-28T20:00:00.000Z");

  it("adds the year when the due day is in another year", () => {
    expect(dueLabel("2027-01-05T00:00:00.000Z", LATE_DECEMBER, TZ)).toEqual({
      text: "Jan 5, 2027",
      overdue: false,
    });
    expect(dueLabel("2026-12-31T00:00:00.000Z", NOW, TZ).text).toBe("Dec 31");
  });

  it("never adds a year to Today, Tomorrow or a weekday", () => {
    expect(dueLabel("2027-01-01T00:00:00.000Z", LATE_DECEMBER, TZ).text).toBe(
      "Fri",
    );
    const newYearsEve = new Date("2026-12-31T20:00:00.000Z");
    expect(dueLabel("2027-01-01T00:00:00.000Z", newYearsEve, TZ).text).toBe(
      "Tomorrow",
    );
  });

  it("takes this year from the user's zone, not UTC", () => {
    // 05:00 UTC on 1 Jan 2027 is still 31 Dec 2026 in Los Angeles.
    const lastEvening = new Date("2027-01-01T05:00:00.000Z");
    expect(dueLabel("2027-01-09T00:00:00.000Z", lastEvening, TZ).text).toBe(
      "Jan 9, 2027",
    );
  });
});

describe("dueChoices", () => {
  const labels = (hasDue: boolean) =>
    dueChoices(NOW, TZ, hasDue).map((c) => c.label);

  it("lists the days, then Pick a date…, then No date when a date is set", () => {
    expect(labels(true)).toEqual([
      "Today",
      "Tomorrow",
      "Friday",
      "Next week",
      "Pick a date…",
      "No date",
    ]);
  });

  it("leaves No date out when there's no date to clear", () => {
    expect(labels(false)).toEqual([
      "Today",
      "Tomorrow",
      "Friday",
      "Next week",
      "Pick a date…",
    ]);
  });

  it("gives each day its date, Pick a date… and No date none", () => {
    const [today, tomorrow, , , pick, clear] = dueChoices(NOW, TZ, true);
    expect(today).toMatchObject({ kind: "day", day: new Date(dueIn(0)) });
    expect(tomorrow).toMatchObject({ kind: "day", day: new Date(dueIn(1)) });
    expect(pick).toEqual({ kind: "pick", label: "Pick a date…" });
    expect(clear).toEqual({ kind: "clear", label: "No date" });
  });
});

describe("rowMeta", () => {
  it("is empty for a plain todo", () => {
    expect(rowMeta(makeTodo(), [], NOW, TZ)).toEqual([]);
  });

  it("lists pin, due, repeat, subtasks, notes and link in spec order", () => {
    const todo = makeTodo({
      pinned: true,
      dueDate: dueIn(-4),
      recurrence: { frequency: "weekly" },
      notes: "Bring the passport photos",
      urls: [makeUrl()],
    });
    const subtasks = [
      makeTodo({ id: "s1", parentId: "todo-1", completed: true }),
      makeTodo({ id: "s2", parentId: "todo-1" }),
    ];
    const parts = rowMeta(todo, subtasks, NOW, TZ);
    expect(parts.map((p) => p.kind)).toEqual([
      "pin",
      "due",
      "repeat",
      "subtasks",
      "notes",
      "link",
    ]);
    expect(parts).toContainEqual({
      kind: "due",
      text: "4 days overdue",
      overdue: true,
      today: false,
    });
    expect(parts).toContainEqual({ kind: "subtasks", text: "1/2" });
    expect(parts).toContainEqual(
      expect.objectContaining({
        kind: "link",
        text: "visitlisboa.com",
        more: 0,
        fetching: false,
      }),
    );
    expect(metaSummary(parts)).toBe(
      "Pinned, 4 days overdue, Repeats weekly, 1/2 subtasks, Notes, 4 words, Link to visitlisboa.com",
    );
  });

  it("flags the link as fetching while its metadata is pending", () => {
    const url = makeUrl({ fetchStatus: "pending", title: null });
    const parts = rowMeta(makeTodo({ urls: [url] }), [], NOW, TZ);
    expect(parts).toContainEqual(
      expect.objectContaining({ kind: "link", fetching: true }),
    );
  });

  it("shows the first link's domain and how many more there are", () => {
    const todo = makeTodo({
      urls: [
        makeUrl({ id: "b", url: "https://example.com/b", position: "a1" }),
        makeUrl({ id: "a", position: "a0" }),
        makeUrl({ id: "c", url: "https://example.com/c", position: "a2" }),
      ],
    });
    const parts = rowMeta(todo, [], NOW, TZ);
    expect(parts).toContainEqual(
      expect.objectContaining({
        kind: "link",
        text: "visitlisboa.com",
        more: 2,
      }),
    );
    expect(metaSummary(parts)).toBe("Link to visitlisboa.com and 2 more");
  });

  it("takes the code-point first link, so Zz comes before a0", () => {
    const todo = makeTodo({
      urls: [
        makeUrl({ id: "a", position: "a0" }),
        makeUrl({ id: "z", url: "https://example.com/z", position: "Zz" }),
      ],
    });
    expect(rowMeta(todo, [], NOW, TZ)).toContainEqual(
      expect.objectContaining({ kind: "link", text: "example.com", more: 1 }),
    );
  });

  it("ignores whitespace-only notes", () => {
    expect(rowMeta(makeTodo({ notes: "  \n" }), [], NOW, TZ)).toEqual([]);
  });

  // The same cases as the Apple app's TodoMetaTests ("note word counts").
  it.each([
    ["Spare", "1 word", "Notes, 1 word"],
    ["Spare set is in the blue bowl", "7 words", "Notes, 7 words"],
    ["  Spare set\n\n  is in the bowl \t", "6 words", "Notes, 6 words"],
    [Array(1240).fill("word").join(" "), "1,240 words", "Notes, 1,240 words"],
  ])("counts the notes' words: %#", (notes, text, spoken) => {
    const parts = rowMeta(makeTodo({ notes }), [], NOW, TZ);
    expect(parts).toEqual([{ kind: "notes", text }]);
    expect(metaSummary(parts)).toBe(spoken);
  });
});

describe("displayTitle", () => {
  it("shows the fetched title for a todo captured as a bare link", () => {
    const url = makeUrl({ url: "https://example.com/a" });
    expect(displayTitle(makeTodo({ title: url.url, urls: [url] }))).toBe(
      "Tram 28 — the complete guide",
    );
  });

  it("falls back to Check {domain} until the fetch lands", () => {
    const url = makeUrl({
      url: "https://example.com/a",
      fetchStatus: "pending",
      title: null,
    });
    expect(displayTitle(makeTodo({ title: url.url, urls: [url] }))).toBe(
      "Check example.com",
    );
  });

  it.each([
    ["a trailing slash", "https://example.com", "https://example.com/"],
    ["trailing punctuation", "https://example.com/a", "https://example.com/a."],
  ])(
    "treats a title that differs from its link by %s as a placeholder",
    (_, title, link) => {
      const fetched = makeUrl({ url: link });
      expect(displayTitle(makeTodo({ title, urls: [fetched] }))).toBe(
        "Tram 28 — the complete guide",
      );
      const pending = makeUrl({
        url: link,
        fetchStatus: "pending",
        title: null,
      });
      expect(displayTitle(makeTodo({ title, urls: [pending] }))).toBe(
        "Check example.com",
      );
    },
  );

  it("strips an attached URL out of a real title", () => {
    const url = makeUrl({ url: "https://example.com/a" });
    expect(
      displayTitle(
        makeTodo({ title: "Read this https://example.com/a", urls: [url] }),
      ),
    ).toBe("Read this");
  });
});

describe("linkDomain", () => {
  it("is the hostname without www.", () => {
    expect(linkDomain("https://www.visitlisboa.com/tram-28")).toBe(
      "visitlisboa.com",
    );
    expect(linkDomain("https://api.example.com/a")).toBe("api.example.com");
  });

  it("falls back to the raw link when it's malformed", () => {
    expect(linkDomain("not a url")).toBe("not a url");
  });
});

describe("planSubmit", () => {
  const opts = { keepDateWords: false, now: NOW, timeZone: TZ };

  it("turns trailing date words into a due day", () => {
    const [todo] = planSubmit("Send invoice friday", opts);
    expect(todo.text).toBe("Send invoice");
    expect(todo.dueDay?.toISOString()).toBe(dueIn(5));
  });

  it("keeps the words when the chip was dismissed", () => {
    expect(
      planSubmit("Send invoice friday", { ...opts, keepDateWords: true }),
    ).toEqual([
      {
        text: "Send invoice friday",
        dueDay: null,
        line: "Send invoice friday",
      },
    ]);
  });

  it("leaves a mid-sentence weekday alone", () => {
    expect(planSubmit("Call Mum about Sunday lunch", opts)).toEqual([
      {
        text: "Call Mum about Sunday lunch",
        dueDay: null,
        line: "Call Mum about Sunday lunch",
      },
    ]);
  });

  it("adds one todo per non-empty line, each parsed", () => {
    const planned = planSubmit("Milk\n\n  Eggs tomorrow \nBread", opts);
    expect(planned.map((p) => p.text)).toEqual(["Milk", "Eggs", "Bread"]);
    expect(planned[1].dueDay?.toISOString()).toBe(dueIn(1));
    expect(planned[1].line).toBe("Eggs tomorrow");
  });

  it("passes an overlong line through whole for smart-create to split", () => {
    const long = "word ".repeat(150).trim();
    expect(planSubmit(long, opts)).toEqual([
      { text: long, dueDay: null, line: long },
    ]);
  });

  it("returns nothing for blank input", () => {
    expect(planSubmit(" \n ", opts)).toEqual([]);
  });
});

describe("dueChipText", () => {
  it("reads like the row label", () => {
    expect(dueChipText(new Date(dueIn(0)), NOW, TZ)).toBe("Today");
    expect(dueChipText(new Date(dueIn(5)), NOW, TZ)).toBe("Fri");
    expect(dueChipText(new Date(dueIn(12)), NOW, TZ)).toBe("Oct 30");
  });

  it("adds the year when the typed day is in another year", () => {
    const now = new Date("2026-12-04T20:00:00.000Z");
    const dueDay = draftDueDay("Renew passport jan 5", { now, timeZone: TZ });
    expect(dueDay).not.toBeNull();
    expect(dueChipText(dueDay as Date, now, TZ)).toBe("Jan 5, 2027");
  });
});

describe("openRows", () => {
  it("keeps open top-level rows of one list, pinned first", () => {
    const todos = [
      makeTodo({ id: "a", position: "a0" }),
      makeTodo({ id: "b", position: "a1", pinned: true }),
      makeTodo({ id: "c", position: "a2", completed: true }),
      makeTodo({ id: "d", position: "a3", parentId: "a" }),
      makeTodo({ id: "e", position: "a4", listId: "other" }),
      makeTodo({ id: "f", position: "a5" }),
    ];
    expect(
      openRows(todos, "list-today", new Set(["f"])).map((t) => t.id),
    ).toEqual(["b", "a"]);
  });

  it("sorts each pinned tier by code point", () => {
    const todos = [
      makeTodo({ id: "a0", position: "a0" }),
      makeTodo({ id: "a0V", position: "a0V" }),
      makeTodo({ id: "Zz", position: "Zz" }),
      makeTodo({ id: "pa1", position: "a1", pinned: true }),
      makeTodo({ id: "pZy", position: "Zy", pinned: true }),
    ];
    expect(openRows(todos, "list-today", new Set()).map((t) => t.id)).toEqual([
      "pZy",
      "pa1",
      "Zz",
      "a0",
      "a0V",
    ]);
  });
});

describe("splitLists", () => {
  it("orders your lists by code point", () => {
    const { collections } = splitLists([
      makeList("a0", "Trips", null, "a0"),
      makeList("today", "Today", "today", "a1"),
      makeList("a0V", "Books", null, "a0V"),
      makeList("Zz", "Groceries", null, "Zz"),
    ]);
    expect(collections.map((l) => l.id)).toEqual(["Zz", "a0", "a0V"]);
  });
});

describe("groupDoneByDay", () => {
  it("groups finished todos newest first under Today / Yesterday / a date", () => {
    const groups = groupDoneByDay(
      [
        makeTodo({
          id: "a",
          completed: true,
          completedAt: "2026-10-18T16:00:00.000Z",
        }),
        makeTodo({
          id: "b",
          completed: true,
          completedAt: "2026-10-17T20:00:00.000Z",
        }),
        makeTodo({
          id: "c",
          completed: true,
          completedAt: "2026-10-12T20:00:00.000Z",
        }),
        makeTodo({ id: "d" }),
      ],
      NOW,
      TZ,
    );
    expect(groups.map((g) => [g.label, g.items.map((t) => t.id)])).toEqual([
      ["Today", ["a"]],
      ["Yesterday", ["b"]],
      ["Monday", ["c"]],
    ]);
  });

  // NOW is Sunday, October 18 2026, 10:00 in Los Angeles. The iPhone's
  // DayLabel.text gives the same words (day-label-fixtures.json).
  it.each([
    [0, "Today"],
    [1, "Yesterday"],
    [2, "Friday"],
    [6, "Monday"],
    [7, "Oct 11"],
    [370, "Oct 13, 2025"],
  ])("%i days ago → %s", (days, label) => {
    const completedAt = new Date(
      NOW.getTime() - days * 86_400_000,
    ).toISOString();
    const [group] = groupDoneByDay(
      [makeTodo({ completed: true, completedAt })],
      NOW,
      TZ,
    );
    expect(group?.label).toBe(label);
  });

  it("counts the day in the user's zone", () => {
    // 06:30 UTC on the 18th is 23:30 on the 17th in Los Angeles.
    const [group] = groupDoneByDay(
      [makeTodo({ completed: true, completedAt: "2026-10-18T06:30:00.000Z" })],
      NOW,
      TZ,
    );
    expect(group?.label).toBe("Yesterday");
  });
});

describe("mastheadSubline", () => {
  it("dates the time lists", () => {
    expect(mastheadSubline("today", 4, NOW, TZ)).toBe(
      "Sunday, October 18 · 4 todos",
    );
    expect(mastheadSubline("thisWeek", 1, NOW, TZ)).toBe(
      "Through Saturday, October 24 · 1 todo",
    );
    expect(mastheadSubline("lists", 2, NOW, TZ)).toBe("2 lists · never age");
    expect(mastheadSubline("done", 0, NOW, TZ)).toBe("Finished todos, by day");
  });
});

describe("board URLs", () => {
  const lists = [
    makeList("list-today", "Today", "today", "a0"),
    makeList("list-groceries", "Groceries", null, "a1"),
  ];

  it("parses the per-list paths", () => {
    expect(parseBoardPath("/")).toBeNull();
    expect(parseBoardPath("/this-week")).toEqual({ kind: "thisWeek" });
    expect(parseBoardPath("/someday/")).toEqual({ kind: "someday" });
    expect(parseBoardPath("/lists")).toEqual({ kind: "lists" });
    expect(parseBoardPath("/list/abc%20d")).toEqual({
      kind: "list",
      id: "abc d",
    });
    expect(parseBoardPath("/todo/t%201")).toEqual({ kind: "todo", id: "t 1" });
    expect(parseBoardPath("/todo/")).toBeNull();
    expect(parseBoardPath("/privacy")).toBeNull();
  });

  it("round-trips through boardPath", () => {
    for (const path of [
      "/today",
      "/this-week",
      "/someday",
      "/lists",
      "/list/x",
      "/todo/x",
    ]) {
      const view = parseBoardPath(path);
      expect(view && boardPath(view)).toBe(path);
    }
    expect(boardUrl("https://nylon.test/", { kind: "list", id: "x" })).toBe(
      "https://nylon.test/list/x",
    );
  });

  it("keys a time list's id as that time list, and / as Today", () => {
    expect(boardViewKey(null, lists)).toBe("today");
    expect(boardViewKey({ kind: "list", id: "list-today" }, lists)).toBe(
      "today",
    );
    expect(boardViewKey({ kind: "list", id: "list-groceries" }, lists)).toBe(
      "list:list-groceries",
    );
    expect(viewForKey("list:list-groceries")).toEqual({
      kind: "list",
      id: "list-groceries",
    });
    expect(viewForKey("someday")).toEqual({ kind: "someday" });
    expect(viewForKey("lists")).toEqual({ kind: "lists" });
    expect(viewForKey("tomorrow")).toBeNull();
  });
});
