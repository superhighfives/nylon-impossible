import {
  type DndContextProps,
  PointerSensor,
  TouchSensor,
} from "@dnd-kit/core";
import { listNameInSentence } from "@nylon-impossible/shared";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { dropPlacement } from "@/lib/dragOrder";
import { todoCreateSaved } from "@/lib/pending-todos";
import type { TodoWithUrls } from "@/types/database";
import { splitLists } from "../model";
import { LONG_PRESS_MS } from "../TodoRow";
import { makeList, makeTodo } from "./fixtures";

const lists = [
  makeList("list-today", "Today", "today"),
  makeList("list-week", "This week", "thisWeek"),
  makeList("list-someday", "Someday", "someday"),
  // Hidden on the wide board; the phone shows every list regardless (#645).
  { ...makeList("list-groceries", "Groceries", null), columnHidden: true },
  makeList("list-studio", "Studio", null, "a1"),
  makeList("list-reading", "Reading", null, "a2"),
];
const startingTodos = [
  makeTodo({ id: "open", title: "Water the plants" }),
  makeTodo({
    id: "finished",
    title: "Email the landlord",
    completed: true,
    completedAt: new Date().toISOString(),
  }),
];
let todos: TodoWithUrls[] = startingTodos;
/** The todos query's refetch; a test can have it bring a todo in. */
const refetch = vi.fn(async () => {});
const { byKind, collections } = splitLists(lists);
/** The lists' load failed: none arrived, with an error instead. */
let listsFailed = false;
let listsFetching = false;
/** Nothing has arrived yet: every page, Done included, says it's loading. */
let boardLoading = false;
const refetchLists = vi.fn(async () => {});
const place = vi.fn();
const destroyList = vi.fn();
/** The client's Reduce motion hint; the drag tests turn it off. */
let reducedMotion = "reduce";

vi.mock("../useBoardData", () => ({
  useBoardData: () => ({
    timeZone: "UTC",
    sweepTimeZone: "UTC",
    lists: listsFailed ? undefined : lists,
    todos,
    byKind: listsFailed ? {} : byKind,
    collections: listsFailed ? [] : collections,
    listName: (id: string) => lists.find((l) => l.id === id)?.name ?? "List",
    listInSentence: (id: string) => {
      const list = lists.find((l) => l.id === id);
      return list ? listNameInSentence(list) : "List";
    },
    actions: {
      checked: new Set(),
      collapsing: new Set(),
      complete: vi.fn(),
      restore: vi.fn(),
      place,
      destroyList,
    },
    subtasksOf: () => [],
    rowsFor: (id: string | undefined) =>
      todos.filter((t) => t.listId === id && !t.completed),
    targets: [],
    loading: boardLoading,
    todosLoading: boardLoading,
    error: null,
    refetch,
    isFetching: false,
    listsFailed,
    refetchLists,
    listsFetching,
  }),
}));
vi.mock("../OvernightNote", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../OvernightNote")>()),
  useOvernightNote: () => ({
    text: "2 moved to this week overnight",
    dismiss: vi.fn(),
    seeKind: "thisWeek",
  }),
}));
vi.mock("@/hooks/useHints", () => ({
  useHints: () => ({ reducedMotion, timeZone: "UTC" }),
}));
const reorderLists = vi.fn();
const updateList = vi.fn();
vi.mock("@/hooks/useLists", () => ({
  useCreateList: () => ({ mutate: vi.fn() }),
  useReorderLists: () => reorderLists,
  useUpdateList: () => ({ mutate: updateList }),
}));
vi.mock("@clerk/tanstack-react-start", () => ({
  useUser: () => ({ user: null }),
  useClerk: () => ({ signOut: vi.fn() }),
}));
vi.mock("../../FeedbackDialog", () => ({
  FeedbackDialog: () => null,
  useCanSendFeedback: () => false,
}));
vi.mock("../Composer", () => ({ Composer: () => null }));
vi.mock("../DetailSheet", () => ({
  DetailSheet: ({ todo }: { todo: TodoWithUrls | null }) =>
    todo ? <div role="dialog" aria-label={`Detail for ${todo.title}`} /> : null,
}));
vi.mock("../ContextMenu", () => ({
  ContextMenu: ({ todo }: { todo: TodoWithUrls | null }) =>
    todo ? <div role="dialog" aria-label={`Menu for ${todo.title}`} /> : null,
  moveMenuFocus: vi.fn(),
}));

// The real DndContext, with its handlers kept so tests can drive a drag:
// jsdom has no layout for dnd-kit's own pointer maths.
let dnd: DndContextProps;
vi.mock("@dnd-kit/core", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@dnd-kit/core")>();
  const { createElement } = await import("react");
  return {
    ...mod,
    DndContext: (props: DndContextProps) => {
      dnd = props;
      return createElement(mod.DndContext, props);
    },
  };
});
vi.mock("../SettingsScreen", () => ({ SettingsScreen: () => null }));

import { PhoneApp } from "../PhoneApp";

beforeAll(() => {
  // jsdom doesn't scroll; the pager's position is set by hand below.
  Element.prototype.scrollTo = vi.fn();
});

const switcher = () => screen.getByRole("navigation", { name: "Lists" });
const doneButton = () =>
  within(switcher()).getByRole("button", { name: "Done" });
const page = (key: string) =>
  document.getElementById(`phone-page-${key}`) as HTMLElement;
const indicator = () =>
  switcher().querySelector("span[aria-hidden=true]") as HTMLElement;

describe("PhoneApp", () => {
  it("puts Done after Lists in the switcher, current only when showing", async () => {
    render(<PhoneApp />);
    const names = within(switcher())
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label") ?? b.textContent);
    expect(names).toEqual(["Today", "This week", "Someday", "Lists", "Done"]);
    expect(doneButton()).not.toHaveAttribute("aria-current");
    expect(page("done")).toHaveAttribute("inert");

    await userEvent.click(doneButton());
    expect(doneButton()).toHaveAttribute("aria-current", "page");
    expect(page("done")).not.toHaveAttribute("inert");
    expect(page("today")).toHaveAttribute("inert");
    // Done has no tab, so the underline goes.
    expect(indicator().style.opacity).toBe("0");
    expect(
      within(page("done")).getByRole("heading", { name: "Done" }),
    ).toBeInTheDocument();
    expect(within(page("done")).getByText("Email the landlord")).toBeVisible();
  });

  it("reaches Done with → from Lists, and End", async () => {
    render(<PhoneApp />);
    const tab = within(switcher()).getByRole("button", { name: "Lists" });
    await userEvent.click(tab);
    expect(indicator().style.opacity).toBe("1");
    await userEvent.keyboard("{ArrowRight}");
    expect(doneButton()).toHaveFocus();
    expect(doneButton()).toHaveAttribute("aria-current", "page");

    await userEvent.keyboard("{Home}");
    expect(
      within(switcher()).getByRole("button", { name: "Today" }),
    ).toHaveAttribute("aria-current", "page");
    await userEvent.keyboard("{End}");
    expect(doneButton()).toHaveAttribute("aria-current", "page");
  });

  it("shows a list whose column is hidden on the wide board", async () => {
    render(<PhoneApp />);
    await userEvent.click(
      within(switcher()).getByRole("button", { name: "Lists" }),
    );
    expect(within(page("lists")).getByText("Groceries")).toBeVisible();
  });

  it("pads New list inside its focus tint", () => {
    render(<PhoneApp />);
    const field = within(page("lists")).getByRole("textbox", {
      name: "New list name",
    });
    expect(field).toHaveClass("n-focus", "px-2", "-ml-2");
  });

  it("leaves Done out of the account sheet", async () => {
    render(<PhoneApp />);
    await userEvent.click(screen.getByRole("button", { name: "Account" }));
    expect(
      (await screen.findAllByRole("menuitem")).map((i) => i.textContent),
    ).toEqual(["Settings", "Sign out"]);
  });

  it("keeps the banner's space on every top-level page, with the pill on Today", async () => {
    render(<PhoneApp />);
    for (const key of ["today", "thisWeek", "someday", "lists", "done"]) {
      expect(page(key).querySelector("[data-banner-slot]")).not.toBeNull();
    }
    const pill = within(page("today")).getByRole("status");
    expect(pill.closest("[data-banner-slot]")).not.toBeNull();
    await userEvent.click(
      within(pill).getByRole("button", { name: "2 moved to this week" }),
    );
    expect(
      within(switcher()).getByRole("button", { name: "This week" }),
    ).toHaveAttribute("aria-current", "page");
  });

  it("swiping settles on the page it lands on, even after a tab tap", async () => {
    render(<PhoneApp />);
    const pager = page("today").parentElement as HTMLElement;
    Object.defineProperty(pager, "clientWidth", { value: 390 });
    // A tab tap starts a scroll to Done that a trackpad swipe cuts short.
    await userEvent.click(doneButton());
    act(() => {
      pager.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
      pager.scrollLeft = 390;
      pager.dispatchEvent(new Event("scroll", { bubbles: true }));
    });
    expect(
      within(switcher()).getByRole("button", { name: "This week" }),
    ).toHaveAttribute("aria-current", "page");
  });
});

describe("PhoneApp /todo/:id", () => {
  afterEach(() => {
    todos = startingTodos;
  });

  it("opens the todo's detail over its page, and the URL names the page", () => {
    todos = [
      ...startingTodos,
      makeTodo({ id: "week", title: "Send invoice", listId: "list-week" }),
    ];
    const onNavigate = vi.fn();
    render(
      <PhoneApp view={{ kind: "todo", id: "week" }} onNavigate={onNavigate} />,
    );
    expect(
      screen.getByRole("dialog", { name: "Detail for Send invoice" }),
    ).toBeInTheDocument();
    expect(
      within(switcher()).getByRole("button", { name: "This week" }),
    ).toHaveAttribute("aria-current", "page");
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenLastCalledWith({ kind: "thisWeek" });
  });

  it("opens a todo in one of your lists on Lists, with /list/:id", () => {
    todos = [
      ...startingTodos,
      makeTodo({ id: "milk", title: "Milk", listId: "list-groceries" }),
    ];
    const onNavigate = vi.fn();
    render(
      <PhoneApp view={{ kind: "todo", id: "milk" }} onNavigate={onNavigate} />,
    );
    expect(
      screen.getByRole("dialog", { name: "Detail for Milk" }),
    ).toBeInTheDocument();
    expect(onNavigate).toHaveBeenLastCalledWith({
      kind: "list",
      id: "list-groceries",
    });
  });

  it("sends an unknown or done todo to /", async () => {
    for (const id of ["nope", "finished"]) {
      const onNavigate = vi.fn();
      render(<PhoneApp view={{ kind: "todo", id }} onNavigate={onNavigate} />);
      await waitFor(() => expect(onNavigate).toHaveBeenCalledTimes(1));
      expect(onNavigate).toHaveBeenLastCalledWith(null);
      expect(screen.queryByRole("dialog", { name: /^Detail for/ })).toBeNull();
      cleanup();
    }
  });

  it("looks again for a todo that isn't in yet, as one just added on the Mac", async () => {
    refetch.mockClear();
    refetch.mockImplementationOnce(async () => {
      todos = [
        ...startingTodos,
        makeTodo({ id: "new", title: "Call Kaiser", listId: "list-today" }),
      ];
    });
    const onNavigate = vi.fn();
    render(
      <PhoneApp view={{ kind: "todo", id: "new" }} onNavigate={onNavigate} />,
    );
    expect(
      await screen.findByRole("dialog", { name: "Detail for Call Kaiser" }),
    ).toBeInTheDocument();
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(onNavigate).not.toHaveBeenCalledWith(null);
  });
});

// #893: a todo you've just added shows under a temp- id, and its create
// swaps in the saved row, with its real id, while the sheet may be open.
describe("PhoneApp: a todo that's still saving", () => {
  afterEach(() => {
    todos = startingTodos;
  });

  it("keeps its detail open when the create returns", () => {
    const temp = makeTodo({ id: "temp-893-sheet", title: "Pack the tent" });
    todos = [temp, ...startingTodos];
    const { rerender } = render(<PhoneApp view={null} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Pack the tent", hidden: true }),
    );
    expect(
      screen.getByRole("dialog", { name: "Detail for Pack the tent" }),
    ).toBeInTheDocument();

    act(() => todoCreateSaved(temp.id, "real-893-sheet"));
    todos = [{ ...temp, id: "real-893-sheet" }, ...startingTodos];
    rerender(<PhoneApp view={null} />);
    expect(
      screen.getByRole("dialog", { name: "Detail for Pack the tent" }),
    ).toBeInTheDocument();
  });
});

describe("PhoneApp empty states", () => {
  afterEach(() => {
    todos = startingTodos;
  });

  it("points an empty Today at this week, and an empty This week at someday", async () => {
    todos = [
      ...["a", "b", "c", "d"].map((id) =>
        makeTodo({ id: `w-${id}`, listId: "list-week" }),
      ),
      makeTodo({ id: "s-a", listId: "list-someday" }),
      makeTodo({ id: "s-b", listId: "list-someday" }),
    ];
    render(<PhoneApp />);
    expect(within(page("today")).getByText("Nothing today.")).toBeVisible();
    await userEvent.click(
      within(page("today")).getByRole("button", {
        name: "4 waiting in this week",
      }),
    );
    expect(
      within(switcher()).getByRole("button", { name: "This week" }),
    ).toHaveAttribute("aria-current", "page");

    todos = todos.filter((t) => t.listId !== "list-week");
    cleanup();
    render(<PhoneApp />);
    expect(
      within(page("thisWeek")).getByRole("button", {
        name: "2 waiting in someday",
      }),
    ).toBeInTheDocument();
  });
});

describe("PhoneApp, before the lists arrive", () => {
  afterEach(() => {
    boardLoading = false;
  });

  it("says Getting your lists… on the time lists and Done", () => {
    boardLoading = true;
    render(<PhoneApp />);
    for (const key of ["today", "thisWeek", "someday", "done"]) {
      expect(
        within(page(key)).getByText("Getting your lists…"),
      ).toHaveAttribute("aria-live", "polite");
    }
  });
});

describe("PhoneApp, lists that fail to load", () => {
  beforeEach(() => {
    listsFailed = true;
    refetchLists.mockClear();
  });
  afterEach(() => {
    listsFailed = false;
    listsFetching = false;
  });

  it("says so on every page but Done, with Try again, and no New list on its own", async () => {
    const { rerender } = render(<PhoneApp />);
    for (const key of ["today", "thisWeek", "someday", "lists"]) {
      const alert = within(page(key)).getByRole("alert");
      expect(alert).toHaveTextContent("Couldn’t load your lists.");
      expect(
        within(alert).getByRole("button", { name: "Try again" }),
      ).toBeInTheDocument();
    }
    // Not an empty account: no empty states, and Lists has no New list.
    expect(screen.queryByText("Nothing today.")).toBeNull();
    expect(
      within(page("lists")).queryByRole("textbox", { name: "New list name" }),
    ).toBeNull();
    expect(within(page("done")).queryByRole("alert")).toBeNull();

    await userEvent.click(
      within(page("today")).getByRole("button", { name: "Try again" }),
    );
    expect(refetchLists).toHaveBeenCalledTimes(1);
    listsFetching = true;
    rerender(<PhoneApp />);
    expect(
      within(page("today")).getByRole("button", { name: "Trying again…" }),
    ).toBeDisabled();
  });
});

describe("PhoneApp, a row that fails to draw", () => {
  afterEach(() => {
    todos = startingTodos;
    vi.restoreAllMocks();
  });

  it("takes down only that page's list, which says so", () => {
    // React logs the caught error; the test is that it's caught.
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { urls: _, ...bare } = makeTodo({
      id: "t-bad",
      title: "Olive oil",
      listId: "list-today",
    });
    todos = [
      bare as TodoWithUrls,
      makeTodo({ id: "w-ok", title: "Send invoice", listId: "list-week" }),
    ];
    render(<PhoneApp />);
    expect(
      within(page("today")).getByText("Couldn’t show this"),
    ).toBeInTheDocument();
    expect(within(page("thisWeek")).getByText("Send invoice")).toBeVisible();
  });
});

describe("PhoneApp reordering", () => {
  const ROW = 48;
  const realOffsetTop = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "offsetTop",
  );
  const realOffsetHeight = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "offsetHeight",
  );
  const realRect = Element.prototype.getBoundingClientRect;
  const realAnimate = Element.prototype.animate;
  const animate = vi.fn();

  const today = () => [
    makeTodo({ id: "p1", title: "Pinned", position: "a0", pinned: true }),
    makeTodo({ id: "t1", title: "Review PR", position: "a0" }),
    makeTodo({ id: "t2", title: "Call Mum", position: "a1" }),
    makeTodo({ id: "t3", title: "Water plants", position: "a2" }),
    makeTodo({ id: "t4", title: "Send invoice", position: "a3" }),
  ];

  beforeEach(() => {
    todos = today();
    place.mockReset();
    animate.mockReset();
    // jsdom has no layout: a row sits at its index × ROW in its list, and
    // on screen where its transform puts it. The touch drag's gap is
    // absolutely placed, so it takes no room.
    Object.defineProperty(HTMLElement.prototype, "offsetTop", {
      configurable: true,
      get(this: HTMLElement) {
        const parent = this.parentElement;
        if (!parent) return 0;
        const inFlow = [...parent.children].filter(
          (el) => !el.matches("[data-drop-gap]"),
        );
        return inFlow.indexOf(this) * ROW;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get: () => ROW,
    });
    Element.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const dy = Number(
        /translateY\((-?[\d.]+)px\)/.exec(this.style?.transform ?? "")?.[1] ??
          0,
      );
      const top = this.matches("li[data-phone-row]") ? this.offsetTop + dy : 0;
      return { top, bottom: top + ROW, height: ROW } as DOMRect;
    };
    Element.prototype.animate = animate;
    document.documentElement.style.setProperty("--n-duration-base", "220ms");
    document.documentElement.style.setProperty(
      "--n-ease-out-strong",
      "cubic-bezier(0.23, 1, 0.32, 1)",
    );
  });

  afterEach(() => {
    todos = startingTodos;
    reducedMotion = "reduce";
    vi.useRealTimers();
    if (realOffsetTop) {
      Object.defineProperty(HTMLElement.prototype, "offsetTop", realOffsetTop);
    }
    if (realOffsetHeight) {
      Object.defineProperty(
        HTMLElement.prototype,
        "offsetHeight",
        realOffsetHeight,
      );
    }
    Element.prototype.getBoundingClientRect = realRect;
    Element.prototype.animate = realAnimate;
    document.documentElement.removeAttribute("style");
  });

  const todo = (id: string) => todos.find((t) => t.id === id) as TodoWithUrls;
  const body = (title: string) =>
    within(page("today"))
      .getAllByRole("button")
      .find(
        (b) =>
          b.hasAttribute("data-row-id") && b.textContent?.startsWith(title),
      ) as HTMLElement;
  const row = (id: string) =>
    page("today")
      .querySelector(`[data-row-id="${id}"]`)
      ?.closest("li") as HTMLElement;
  const titles = () =>
    [...page("today").querySelectorAll("li[data-phone-row]")].map((li) =>
      li.querySelector("[data-row-id]")?.getAttribute("data-row-id"),
    );
  const line = () =>
    page("today").querySelector<HTMLElement>("[data-drop-indicator]");
  const menu = () => screen.queryByRole("dialog", { name: /^Menu for/ });

  // Each row is grabbed 22px down; a touch starts with a touch event.
  const touchAt = (y: number) =>
    ({ type: "touchstart", touches: [{ clientX: 20, clientY: y }] }) as never;
  const mouseAt = (y: number) => new MouseEvent("pointerdown", { clientY: y });
  const event = (id: string, activatorEvent: unknown, deltaY = 0) =>
    ({
      active: {
        id,
        data: { current: { todo: todo(id), listId: "list-today" } },
      },
      over: null,
      activatorEvent,
      delta: { x: 0, y: deltaY },
    }) as never;
  const drive = (id: string, at: unknown) => {
    const index = todos.findIndex((t) => t.id === id);
    const grab = index * ROW + 22;
    const activator = typeof at === "function" ? at(grab) : at;
    act(() => dnd.onDragStart?.(event(id, activator)));
    return {
      move: (deltaY: number) =>
        act(() => dnd.onDragMove?.(event(id, activator, deltaY))),
      end: (deltaY: number) =>
        act(() => dnd.onDragEnd?.(event(id, activator, deltaY))),
      cancel: () => act(() => dnd.onDragCancel?.(event(id, activator))),
    };
  };

  it("touch: a long-press lifts the row, and dragging saves the slot's position", () => {
    reducedMotion = "no-preference";
    render(<PhoneApp />);
    const drag = drive("t1", touchAt);
    expect(row("t1")).toHaveAttribute("data-lifted");
    // Review PR's middle is at 72: down 80 is past Call Mum's middle (120)
    // but not Water plants' (168), so it goes after Call Mum.
    drag.move(80);
    expect(row("t2").style.transform).toBe(`translateY(${-ROW}px)`);
    expect(row("t2").style.transition).toContain("transform");
    expect(row("t3").style.transform).toBe("");
    expect(row("p1").style.transform).toBe("");
    // Touch parts the rows into a soft yellow gap; there's no line.
    expect(line()).toBeNull();
    const gap = page("today").querySelector<HTMLElement>("[data-drop-gap]");
    expect(gap?.style.top).toBe(`${row("t2").offsetTop}px`);
    // The lifted row keeps its look and doesn't fade.
    expect(row("t1")).not.toHaveClass("opacity-35");

    const expected = dropPlacement(today(), todo("t1"), 2).position;
    drag.end(80);
    expect(place).toHaveBeenCalledTimes(1);
    expect(place).toHaveBeenCalledWith(todo("t1"), "list-today", expected);
    // The dropped order shows straight away, and settles from where the
    // lifted row was.
    expect(titles()).toEqual(["p1", "t2", "t1", "t3", "t4"]);
    expect(row("t1")).not.toHaveAttribute("data-lifted");
    expect(row("t2").style.transform).toBe("");
    const t1 = animate.mock.contexts.indexOf(row("t1"));
    expect(t1).toBeGreaterThanOrEqual(0);
    expect(animate.mock.calls[t1][0][0]).toEqual({
      transform: `translateY(${-ROW}px)`,
    });
  });

  it("touch: rows part and settle without sliding under reduced motion", () => {
    render(<PhoneApp />);
    const drag = drive("t1", touchAt);
    drag.move(80);
    expect(row("t2").style.transform).toBe(`translateY(${-ROW}px)`);
    expect(row("t2").style.transition).toBe("none");
    drag.end(80);
    expect(place).toHaveBeenCalledTimes(1);
    expect(animate).not.toHaveBeenCalled();
  });

  it("touch: holding still keeps the menu; moving after the lift closes it and drags", () => {
    vi.useFakeTimers();
    render(<PhoneApp />);
    fireEvent.pointerDown(body("Review PR"), {
      button: 0,
      pointerType: "touch",
      clientX: 20,
      clientY: 70,
    });
    act(() => vi.advanceTimersByTime(LONG_PRESS_MS));
    expect(menu()).toHaveAccessibleName("Menu for Review PR");

    // The finger lifts without moving: the menu stays, nothing is saved.
    let drag = drive("t1", touchAt);
    drag.move(4);
    drag.end(4);
    expect(menu()).not.toBeNull();
    expect(place).not.toHaveBeenCalled();

    // Lifted again, it moves past the slop: the menu closes and it drags.
    drag = drive("t1", touchAt);
    drag.move(30);
    expect(menu()).toBeNull();
    drag.move(80);
    expect(row("t2").style.transform).toBe(`translateY(${-ROW}px)`);
  });

  it("touch: a pinned row's gap stays among the pinned", () => {
    todos = [
      makeTodo({ id: "p1", title: "Pinned", position: "a0", pinned: true }),
      makeTodo({
        id: "p2",
        title: "Also pinned",
        position: "a1",
        pinned: true,
      }),
      ...today().slice(1),
    ];
    render(<PhoneApp />);
    const drag = drive("p1", touchAt);
    // Down past every row: the gap stops after the last pinned one.
    drag.move(4 * ROW);
    expect(row("p2").style.transform).toBe(`translateY(${-ROW}px)`);
    for (const id of ["t1", "t2", "t3", "t4"]) {
      expect(row(id).style.transform).toBe("");
    }
    const { index, position } = dropPlacement(todos, todo("p1"), 5);
    expect(index).toBe(1);
    expect(position > "a1").toBe(true);
    drag.end(4 * ROW);
    expect(place).toHaveBeenCalledWith(todo("p1"), "list-today", position);
    expect(titles()).toEqual(["p2", "p1", "t1", "t2", "t3", "t4"]);
  });

  it("releasing where it started, or a cancelled touch, saves nothing", () => {
    render(<PhoneApp />);
    let drag = drive("t2", touchAt);
    drag.move(60);
    drag.move(5);
    drag.end(5);
    drag = drive("t2", touchAt);
    drag.move(80);
    expect(row("t3").style.transform).toBe(`translateY(${-ROW}px)`);
    drag.cancel();
    expect(row("t3").style.transform).toBe("");
    expect(place).not.toHaveBeenCalled();
    expect(titles()).toEqual(["p1", "t1", "t2", "t3", "t4"]);
  });

  it("a mouse drags after 6px, with no long-press, lifting the row and parting the rows", () => {
    vi.useFakeTimers();
    render(<PhoneApp />);
    // No long-press with a mouse: right-click opens the menu instead.
    fireEvent.pointerDown(body("Review PR"), {
      button: 0,
      pointerType: "mouse",
    });
    act(() => vi.advanceTimersByTime(LONG_PRESS_MS * 2));
    expect(menu()).toBeNull();
    vi.useRealTimers();

    const sensors = dnd.sensors ?? [];
    const touch = sensors.find((s) => s.sensor === TouchSensor);
    expect(touch?.options).toEqual({
      activationConstraint: { delay: LONG_PRESS_MS, tolerance: 10 },
    });
    const pointer = sensors.find(
      (s) => s.sensor.prototype instanceof PointerSensor,
    );
    expect(pointer?.options).toEqual({ activationConstraint: { distance: 6 } });
    const activate = (pointerType: string) =>
      pointer?.sensor.activators[0].handler(
        {
          nativeEvent: { pointerType, isPrimary: true, button: 0 },
        } as never,
        {},
        {} as never,
      );
    expect(activate("touch")).toBe(false);
    expect(activate("mouse")).toBe(true);
    expect(activate("pen")).toBe(true);

    const drag = drive("t1", mouseAt);
    // The row lifts in place, as touch does: no preview card, no fade.
    expect(row("t1")).toHaveAttribute("data-lifted");
    expect(document.querySelector("[data-drag-preview]")).toBeNull();
    drag.move(80);
    // Call Mum parts up around a soft yellow gap; there's no line.
    expect(row("t2").style.transform).toBe(`translateY(${-ROW}px)`);
    for (const id of ["p1", "t3", "t4"]) {
      expect(row(id).style.transform).toBe("");
    }
    const gap = page("today").querySelector<HTMLElement>("[data-drop-gap]");
    expect(gap?.style.top).toBe(`${row("t2").offsetTop}px`);
    expect(line()).toBeNull();
    expect(row("t1")).not.toHaveClass("opacity-35");
    // No menu opens and the drag doesn't close one.
    expect(menu()).toBeNull();
    drag.end(80);
    expect(page("today").querySelector("[data-drop-gap]")).toBeNull();
    expect(place).toHaveBeenCalledWith(
      todo("t1"),
      "list-today",
      dropPlacement(today(), todo("t1"), 2).position,
    );
  });
});

describe("PhoneApp: reordering lists on the Lists page", () => {
  const ROW = 56;
  const entries = () => [
    ...page("lists").querySelectorAll<HTMLElement>("li[data-list-entry]"),
  ];
  const entry = (id: string) =>
    page("lists").querySelector<HTMLElement>(
      `li[data-list-entry="${id}"]`,
    ) as HTMLElement;
  const gap = () => page("lists").querySelector<HTMLElement>("[data-drop-gap]");

  /** jsdom has no layout: each list's row is ROW tall, the group at 200. */
  const layOut = () => {
    const group = page("lists").querySelector<HTMLElement>(
      '[data-list-group="phone"]',
    ) as HTMLElement;
    group.getBoundingClientRect = () => ({ top: 200 }) as DOMRect;
    entries().forEach((li, i) => {
      Object.defineProperty(li, "offsetTop", { value: i * ROW });
      Object.defineProperty(li, "offsetHeight", { value: ROW });
    });
  };

  /** A long-press drag of list `id`, started `grab` px into its row. */
  const driveList = (id: string, grab = 20) => {
    const index = entries().findIndex((li) => li.dataset.listEntry === id);
    const activatorEvent = {
      type: "touchstart",
      touches: [{ clientX: 100, clientY: 200 + index * ROW + grab }],
    };
    const ev = (deltaY: number) =>
      ({
        active: {
          id: `list:${id}`,
          data: { current: { kind: "list", id, group: "phone" } },
        },
        over: null,
        activatorEvent,
        delta: { x: 0, y: deltaY },
      }) as never;
    act(() => dnd.onDragStart?.(ev(0)));
    return {
      move: (deltaY: number) => act(() => dnd.onDragMove?.(ev(deltaY))),
      end: (deltaY: number) => act(() => dnd.onDragEnd?.(ev(deltaY))),
    };
  };

  beforeEach(() => {
    reorderLists.mockReset();
    reducedMotion = "no-preference";
  });
  afterEach(() => {
    reducedMotion = "reduce";
  });

  it("long-press and drag parts the rows around a gap, and saves the new order", () => {
    render(<PhoneApp />);
    layOut();
    expect(entries().map((li) => li.dataset.listEntry)).toEqual([
      "list-groceries",
      "list-studio",
      "list-reading",
    ]);
    // The time lists aren't on the page to drag.
    expect(entry("list-today")).toBeNull();

    // Reading, the last, up past Groceries' middle: first.
    const drag = driveList("list-reading");
    drag.move(-2 * ROW);
    expect(entry("list-reading")).toHaveAttribute("data-lifted");
    expect(entry("list-groceries").style.transform).toBe(
      `translateY(${ROW}px)`,
    );
    expect(entry("list-studio").style.transform).toBe(`translateY(${ROW}px)`);
    expect(gap()).toHaveStyle({ top: "0px", height: `${ROW}px` });
    // A gap, never the line.
    expect(page("lists").querySelector("[data-drop-indicator]")).toBeNull();

    drag.end(-2 * ROW);
    expect(gap()).toBeNull();
    expect(reorderLists).toHaveBeenCalledTimes(1);
    const [moves] = reorderLists.mock.calls[0];
    expect(moves).toHaveLength(1);
    expect(moves[0].id).toBe("list-reading");
    expect(moves[0].position < "a0").toBe(true);
    // The dropped order shows straight away, before the save comes back.
    expect(entries().map((li) => li.dataset.listEntry)).toEqual([
      "list-reading",
      "list-groceries",
      "list-studio",
    ]);
  });

  it("let go where it started saves nothing", () => {
    render(<PhoneApp />);
    layOut();
    const drag = driveList("list-studio");
    drag.move(4);
    drag.end(4);
    expect(reorderLists).not.toHaveBeenCalled();
  });
});

describe("PhoneApp, This week's fade", () => {
  afterEach(() => {
    todos = startingTodos;
  });

  it("fades This week's titles by their time there, and no other page's", () => {
    const daysAgo = (days: number) =>
      new Date(Date.now() - days * 86_400_000).toISOString();
    todos = [
      makeTodo({
        id: "w0",
        title: "Just arrived",
        listId: "list-week",
        position: "a0",
        listEnteredAt: daysAgo(1),
      }),
      makeTodo({
        id: "w1",
        title: "Halfway through",
        listId: "list-week",
        position: "a1",
        listEnteredAt: daysAgo(4.5),
      }),
      makeTodo({
        id: "w2",
        title: "A week in",
        listId: "list-week",
        position: "a2",
        listEnteredAt: daysAgo(7),
      }),
      makeTodo({
        id: "t",
        title: "Old today",
        listId: "list-today",
        listEnteredAt: daysAgo(8),
      }),
      makeTodo({
        id: "s",
        title: "Old someday",
        listId: "list-someday",
        listEnteredAt: daysAgo(8),
      }),
    ];
    render(<PhoneApp />);
    const color = (key: string, title: string) =>
      (within(page(key)).getByText(title) as HTMLElement).style.color;
    expect(color("thisWeek", "Just arrived")).toBe("");
    expect(color("thisWeek", "Halfway through")).toBe(
      "color-mix(in srgb, var(--n-color-ink-muted) 50%, var(--n-color-ink))",
    );
    expect(color("thisWeek", "A week in")).toBe("var(--n-color-ink-muted)");
    expect(color("today", "Old today")).toBe("");
    expect(color("someday", "Old someday")).toBe("");
  });
});

describe("PhoneApp, when the sweep moves a todo", () => {
  afterEach(() => {
    todos = startingTodos;
    vi.useRealTimers();
  });

  it("says when on Today and This week, inside the window only", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    // The user's zone is UTC (`sweepTimeZone`): the sweep's midnight is
    // 00:00 UTC.
    vi.setSystemTime(new Date("2026-06-17T23:15:00.000Z"));
    todos = [
      makeTodo({
        id: "t1",
        title: "Added yesterday",
        listId: "list-today",
        position: "a0",
        listEnteredAt: "2026-06-16T04:00:00.000Z",
      }),
      makeTodo({
        id: "t2",
        title: "Added today",
        listId: "list-today",
        position: "a1",
        listEnteredAt: "2026-06-17T08:00:00.000Z",
      }),
      makeTodo({
        id: "w7",
        title: "A week in",
        listId: "list-week",
        position: "a0",
        listEnteredAt: "2026-06-10T12:00:00.000Z",
      }),
      makeTodo({
        id: "w6",
        title: "Six days in",
        listId: "list-week",
        position: "a1",
        listEnteredAt: "2026-06-11T12:00:00.000Z",
      }),
      makeTodo({
        id: "w4",
        title: "Four days in",
        listId: "list-week",
        position: "a2",
        listEnteredAt: "2026-06-13T12:00:00.000Z",
      }),
      makeTodo({
        id: "s",
        title: "Old someday",
        listId: "list-someday",
        listEnteredAt: "2026-06-01T00:00:00.000Z",
      }),
    ];
    render(<PhoneApp />);
    const description = (key: string, title: string) =>
      within(page(key))
        .getByText(title)
        .closest("button")
        ?.getAttribute("aria-description") ?? null;
    expect(description("today", "Added yesterday")).toBe(
      "Moves in under 1 hour",
    );
    expect(
      within(page("today")).getByText("Moves in under 1 hour"),
    ).toBeInTheDocument();
    expect(description("today", "Added today")).toBeNull();
    expect(description("thisWeek", "A week in")).toBe("Moves tonight");
    expect(description("thisWeek", "Six days in")).toBe("Moves tomorrow");
    expect(description("thisWeek", "Four days in")).toBeNull();
    expect(description("someday", "Old someday")).toBeNull();
  });
});

describe("PhoneApp: a list page's ⋯ menu", () => {
  const options = () => screen.getByRole("button", { name: "List options" });
  const openList = () =>
    render(<PhoneApp view={{ kind: "list", id: "list-groceries" }} />);
  const rename = async () => {
    await userEvent.click(options());
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Rename" }),
    );
    return screen.getByRole("textbox", { name: "List name" });
  };

  beforeEach(() => {
    updateList.mockReset();
    destroyList.mockReset();
  });

  it("offers Rename, then Delete list in red, as the iPhone does", async () => {
    openList();
    await userEvent.click(options());
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual(["Rename", "Delete list"]);
    expect(items[1]).toHaveClass("text-n-destructive");
  });

  it("puts the ⋯ on the title's row, 44px square", () => {
    openList();
    expect(options()).toHaveClass("size-11");
    const heading = within(page("lists")).getByRole("heading", { level: 1 });
    expect(heading.parentElement).toContainElement(options());
    expect(heading).toHaveClass("min-w-0", "flex-1", "wrap-break-word");
  });

  it("Rename turns the title into a field with its text selected, in the title's place", async () => {
    openList();
    const field = await rename();
    expect(field).toHaveFocus();
    expect(field).toHaveValue("Groceries");
    expect((field as HTMLTextAreaElement).selectionStart).toBe(0);
    expect((field as HTMLTextAreaElement).selectionEnd).toBe(9);
    // Wraps as the title does, with the text where the title's was.
    expect(field).toHaveClass(
      "field-sizing-content",
      "text-n-phone-display",
      "-mx-2",
      "px-2",
    );
    expect(
      within(page("lists")).getByRole("heading", { level: 1 }),
    ).toContainElement(field);
  });

  it("Return saves the new name, with extra spaces dropped", async () => {
    openList();
    const field = await rename();
    await userEvent.clear(field);
    await userEvent.type(field, "  Weekly   shop {Enter}");
    expect(updateList).toHaveBeenCalledTimes(1);
    expect(updateList).toHaveBeenCalledWith({
      id: "list-groceries",
      input: { name: "Weekly shop" },
    });
    expect(
      screen.queryByRole("textbox", { name: "List name" }),
    ).not.toBeInTheDocument();
  });

  it("leaving the field saves", async () => {
    openList();
    const field = await rename();
    await userEvent.clear(field);
    await userEvent.type(field, "Errands");
    act(() => field.blur());
    expect(updateList).toHaveBeenCalledTimes(1);
    expect(updateList).toHaveBeenCalledWith({
      id: "list-groceries",
      input: { name: "Errands" },
    });
  });

  it("Esc cancels, and an empty or unchanged name saves nothing", async () => {
    openList();
    let field = await rename();
    await userEvent.type(field, "Errands{Escape}");
    expect(
      screen.queryByRole("textbox", { name: "List name" }),
    ).not.toBeInTheDocument();
    expect(
      within(page("lists")).getByRole("heading", { level: 1 }),
    ).toHaveTextContent("Groceries");

    field = await rename();
    await userEvent.clear(field);
    await userEvent.type(field, "   {Enter}");

    field = await rename();
    await userEvent.type(field, "{Enter}");
    expect(updateList).not.toHaveBeenCalled();
  });

  it("Delete list goes straight back to Lists, with destroyList's Undo", async () => {
    openList();
    await userEvent.click(options());
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Delete list" }),
    );
    expect(destroyList).toHaveBeenCalledTimes(1);
    expect(destroyList).toHaveBeenCalledWith(
      expect.objectContaining({ id: "list-groceries", name: "Groceries" }),
    );
    // No confirmation: Lists is back at once.
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(
      within(page("lists")).getByRole("heading", { level: 1 }),
    ).toHaveTextContent("Lists");
    expect(
      within(page("lists")).getByRole("textbox", { name: "New list name" }),
    ).toBeInTheDocument();
  });

  it("isn't on Today, This week, Someday, Lists or Done", () => {
    render(<PhoneApp />);
    for (const key of ["today", "thisWeek", "someday", "lists", "done"]) {
      expect(
        within(page(key)).queryByRole("button", { name: "List options" }),
      ).toBeNull();
    }
  });
});
