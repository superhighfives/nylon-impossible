import { DndContext } from "@dnd-kit/core";
import {
  APP_COPY,
  BOARD_TIME_KINDS,
  type BoardView,
  EMPTY_COPY,
  EMPTY_NEXT,
  waitingIn,
} from "@nylon-impossible/shared";
import { useHydrated } from "@tanstack/react-router";
import { generateKeyBetween } from "fractional-indexing";
import { ArrowRight, Check, ChevronRight, Plus } from "lucide-react";
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { RAISED } from "@/components/ui/styles";
import { ViewBoundary } from "@/components/ViewBoundary";
import {
  type ListDrag,
  ListDropGap,
  routeDrag,
  useListDrag,
  useListEntry,
  useListSettle,
} from "@/components/wide/useListDrag";
import { useHints } from "@/hooks/useHints";
import {
  useCreateList,
  useReorderLists,
  useUpdateList,
} from "@/hooks/useLists";
import { useNow } from "@/hooks/useNow";
import { savedTodoId } from "@/lib/pending-todos";
import type { SerializedList, TodoWithUrls } from "@/types/database";
import { FeedbackDialog, useCanSendFeedback } from "../FeedbackDialog";
import { AccountSheet } from "./AccountSheet";
import { Composer } from "./Composer";
import { ContextMenu } from "./ContextMenu";
import { DetailSheet } from "./DetailSheet";
import { DonePage } from "./DonePage";
import { EmptyLine } from "./EmptyLine";
import { ListMasthead } from "./ListMasthead";
import { BackButton, Masthead } from "./Masthead";
import {
  boardViewKey,
  DONE_PAGE,
  mastheadSubline,
  PAGES,
  type PageKey,
  plural,
  viewForKey,
  viewForList,
} from "./model";
import { OvernightPill, useOvernightNote } from "./OvernightNote";
import { PhoneRows } from "./PhoneRows";
import { SettingsScreen } from "./SettingsScreen";
import { useBoardData } from "./useBoardData";
import { usePhoneDrag } from "./usePhoneDrag";

const EMPTY: TodoWithUrls[] = [];

/** The Lists page's group of your lists, as a list drag names it. */
const PHONE_LIST_GROUP = "phone";

/**
 * One of your lists on the Lists page: tap to open it, or long-press and
 * drag to reorder, as on the iPhone. The rows part around a soft gap where
 * it'll land, and the lifted one follows the finger.
 */
function ListPageRow({
  list,
  index,
  count,
  drag,
  animate,
  onOpen,
}: {
  list: SerializedList;
  index: number;
  count: number;
  drag: ListDrag | null;
  animate: boolean;
  onOpen: (list: SerializedList) => void;
}) {
  const entry = useListEntry({
    id: list.id,
    group: PHONE_LIST_GROUP,
    index,
    drag,
    animate,
  });
  return (
    <li
      ref={entry.ref}
      data-list-entry={list.id}
      data-lifted={entry.lifted ? "" : undefined}
      style={entry.style}
      className={`relative ${entry.lifted ? "z-10" : ""}`}
    >
      <div
        style={entry.card}
        className={entry.lifted ? `${RAISED} n-lifted` : undefined}
      >
        {/* Named by the list, the count as its description ("Groceries,
            4 todos"), so the name matches what's visible. */}
        <button
          type="button"
          aria-describedby={`phone-list-count-${list.id}`}
          {...entry.listeners}
          onClick={() => onOpen(list)}
          className={`mx-5 flex min-h-11 w-[calc(100%-2.5rem)] cursor-pointer touch-pan-y items-center gap-3 py-3.5 text-left text-n-ink select-none n-focus-inset [-webkit-touch-callout:none] ${
            entry.lifted ? "" : "border-b border-n-hairline"
          }`}
        >
          <span className="min-w-0 flex-1 truncate font-n-display text-n-phone-title">
            {list.name}
          </span>
          <span
            aria-hidden="true"
            className="text-n-phone-secondary text-n-ink-muted tabular-nums"
          >
            {count}
          </span>
          <span id={`phone-list-count-${list.id}`} hidden>
            {plural(count, "todo")}
          </span>
          <ChevronRight
            size={18}
            strokeWidth={2.2}
            aria-hidden="true"
            className="text-n-ink-muted"
          />
        </button>
      </div>
    </li>
  );
}

/** The pager page a view opens on: a time list, or Lists for any list. */
function pageForView(view: BoardView | null | undefined): number {
  if (!view) return 0;
  if (view.kind === "list") return 3;
  const index = PAGES.findIndex((p) => p.key === view.kind);
  return index < 0 ? 0 : index;
}

/**
 * The phone layout (web under 1024px): the Today · This week · Someday ·
 * Lists switcher with Done's check beside the avatar, horizontally paged
 * lists, the keyboard-attached composer, and the detail sheet, context menu
 * and Settings above them.
 * Data comes from `useBoardData`, shared with the wide layout.
 */
export function PhoneApp({
  view = null,
  onNavigate,
}: {
  /**
   * The view the URL names (`/this-week`, `/list/:id`, `/todo/:id`); null
   * is Today.
   */
  view?: BoardView | null;
  /** Keeps the URL in step as you page and open lists. */
  onNavigate?: (view: BoardView | null) => void;
} = {}) {
  const { reducedMotion } = useHints();
  const {
    timeZone,
    sweepTimeZone,
    lists,
    todos,
    byKind,
    collections: savedCollections,
    listName,
    listInSentence,
    actions,
    subtasksOf,
    rowsFor,
    targets,
    loading,
    todosLoading,
    error,
    refetch,
    isFetching,
    listsFailed,
    refetchLists,
    listsFetching,
  } = useBoardData();
  // What the smoke suite and the marketing captures wait for: loaded and
  // hydrated. The server renders the board with its data (#830), so without
  // the second they'd act before the rows answer.
  const hydrated = useHydrated();
  const createList = useCreateList();
  const reorderLists = useReorderLists();
  const updateList = useUpdateList();
  const listDrag = useListDrag({
    lists: savedCollections,
    onMove: reorderLists,
  });
  /** Your lists, in order: a just-dropped one until it's saved. */
  const collections = listDrag.ordered(savedCollections);
  const listsRef = useRef<HTMLUListElement>(null);
  useListSettle(listsRef, listDrag.settle);

  const [pageIndex, setPageIndex] = useState(() => pageForView(view));
  const [collectionId, setCollectionId] = useState<string | null>(() =>
    view?.kind === "list" ? view.id : null,
  );
  const [detailId, setDetailId] = useState<string | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [account, setAccount] = useState(false);
  const [feedback, setFeedback] = useState(false);
  const canSendFeedback = useCanSendFeedback();
  const [settings, setSettings] = useState(false);
  const [newList, setNewList] = useState("");

  const pagerRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLDivElement>(null);
  const switcherRef = useRef<HTMLElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  /**
   * The page `goTo` is scrolling to, until it gets there, a finger or
   * trackpad takes over, or the scroll ends somewhere else.
   */
  const scrollingTo = useRef<number | null>(null);

  const drag = usePhoneDrag({
    rowsFor,
    place: actions.place,
    onLiftMove: () => setMenuId(null),
  });

  const now = useNow();
  const overnight = useOvernightNote(todos, byKind.today?.id);

  const page = PAGES[pageIndex]?.key ?? "today";
  const currentListId =
    page === "lists"
      ? collectionId
      : page === "done"
        ? null
        : (byKind[page]?.id ?? null);

  // --- Paging ---------------------------------------------------------------

  /**
   * Slide the switcher's yellow underline under the tab at `position`. Done
   * has no tab (its check turns yellow instead), so the underline fades out
   * past Lists.
   */
  const placeIndicator = useCallback((position: number) => {
    const nav = navRef.current;
    const bar = indicatorRef.current;
    if (!nav || !bar) return;
    const buttons = nav.querySelectorAll<HTMLElement>("[data-page-tab]");
    const lo = Math.max(0, Math.min(buttons.length - 1, Math.floor(position)));
    const hi = Math.min(buttons.length - 1, lo + 1);
    const t = position - lo;
    const a = buttons[lo];
    const b = buttons[hi];
    if (!a || !b) return;
    const left = a.offsetLeft + (b.offsetLeft - a.offsetLeft) * t;
    const width = a.offsetWidth + (b.offsetWidth - a.offsetWidth) * t;
    bar.style.transform = `translateX(${left}px)`;
    bar.style.width = `${width}px`;
    bar.style.opacity = `${Math.max(0, Math.min(1, buttons.length - position))}`;
  }, []);

  useLayoutEffect(() => {
    placeIndicator(pageIndex);
  }, [pageIndex, placeIndicator]);

  // Open on the URL's page without animating to it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: first paint only
  useLayoutEffect(() => {
    const pager = pagerRef.current;
    if (pager) pager.scrollLeft = pageIndex * pager.clientWidth;
  }, []);

  useEffect(() => {
    const onResize = () => {
      const pager = pagerRef.current;
      if (pager) pager.scrollLeft = pageIndex * pager.clientWidth;
      placeIndicator(pageIndex);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [pageIndex, placeIndicator]);

  const onPagerScroll = () => {
    const pager = pagerRef.current;
    if (!pager || pager.clientWidth === 0) return;
    const position = pager.scrollLeft / pager.clientWidth;
    placeIndicator(position);
    const settled = Math.round(position);
    if (Math.abs(position - settled) >= 0.02) return;
    // A tap on a tab scrolls past the pages in between; they aren't visits.
    if (scrollingTo.current !== null && settled !== scrollingTo.current) return;
    scrollingTo.current = null;
    if (settled !== pageIndex) setPageIndex(settled);
  };

  /** A finger or trackpad took over, or the scroll stopped short: settle where it is. */
  const releaseScroll = () => {
    if (scrollingTo.current === null) return;
    scrollingTo.current = null;
    onPagerScroll();
  };

  const goTo = useCallback(
    (index: number) => {
      const pager = pagerRef.current;
      setPageIndex(index);
      if (!pager) return;
      const left = index * pager.clientWidth;
      // Already there means no scroll event will clear it.
      scrollingTo.current =
        Math.abs(pager.scrollLeft - left) > 1 ? index : null;
      pager.scrollTo({
        left,
        behavior: reducedMotion === "reduce" ? "auto" : "smooth",
      });
    },
    [reducedMotion],
  );

  const goToList = useCallback(
    (listId: string) => {
      const kind = lists?.find((l) => l.id === listId)?.systemKind;
      if (kind) {
        goTo(BOARD_TIME_KINDS.indexOf(kind));
        return;
      }
      setCollectionId(listId);
      goTo(3);
    },
    [goTo, lists],
  );

  // --- URL -----------------------------------------------------------------
  // The URL and the pager agree on one key ("thisWeek", "list:<id>"). A new
  // URL (back/forward, a pasted link, or lists loading and resolving a time
  // list's id) moves the pager; paging or opening a list rewrites the URL.

  const urlKey = boardViewKey(view, lists);
  const stateKey =
    page === "lists" ? (collectionId ? `list:${collectionId}` : "lists") : page;
  const syncedKey = useRef(urlKey);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the URL changes
  useEffect(() => {
    if (urlKey === syncedKey.current) return;
    syncedKey.current = urlKey;
    if (view?.kind === "todo") return;
    if (urlKey.startsWith("list:")) {
      setCollectionId(urlKey.slice(5));
      goTo(3);
      return;
    }
    // A `/list/<id>` that turned out to be a time list seeded collectionId;
    // drop it, or the Lists tab would reopen the time list as a collection.
    const seededKind = lists?.find((l) => l.id === collectionId)?.systemKind;
    if (urlKey === "lists" || seededKind) setCollectionId(null);
    goTo(
      Math.max(
        0,
        PAGES.findIndex((p) => p.key === urlKey),
      ),
    );
  }, [urlKey]);

  // `/todo/:id` (the Mac's menu bar hands a todo over this way): once the
  // todos are in, its page, with its detail open over it, and the URL names
  // the page. One that's done, gone or not yours goes to `/`, as a missing
  // `/list/:id` does. One the Mac added a moment ago can reach the server
  // after this page's first fetch, so a todo that isn't there at all is
  // looked for once more before going to `/`.
  const [recheckedTodo, setRecheckedTodo] = useState<string | null>(null);
  const recheckingTodo = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when a todo's URL arrives, once todos are in
  useEffect(() => {
    if (view?.kind !== "todo" || loading || todosLoading) return;
    const id = view.id;
    if (!todos.some((t) => t.id === id) && recheckedTodo !== id) {
      if (recheckingTodo.current !== id) {
        recheckingTodo.current = id;
        void refetch().finally(() => setRecheckedTodo(id));
      }
      return;
    }
    const todo = todos.find((t) => t.id === id && !t.completed);
    const next = todo ? viewForList(todo.listId, lists) : null;
    syncedKey.current = boardViewKey(next, lists);
    if (todo) {
      goToList(todo.listId);
      setDetailId(todo.id);
    } else {
      goTo(0);
    }
    onNavigate?.(next);
  }, [urlKey, loading, todosLoading, recheckedTodo]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the view changes
  useEffect(() => {
    // A todo's URL waits for the todos, above, rather than becoming Today.
    if (view?.kind === "todo") return;
    if (stateKey === syncedKey.current) return;
    syncedKey.current = stateKey;
    const next = viewForKey(stateKey);
    if (next) onNavigate?.(next);
  }, [stateKey]);

  const onNavKey = (e: KeyboardEvent<HTMLElement>) => {
    const delta = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const to =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? PAGES.length - 1
          : pageIndex + delta;
    if (
      (delta === 0 && e.key !== "Home" && e.key !== "End") ||
      to < 0 ||
      to >= PAGES.length
    ) {
      return;
    }
    e.preventDefault();
    goTo(to);
    switcherRef.current
      ?.querySelectorAll<HTMLElement>("[data-page-button]")
      [to]?.focus();
  };

  // `n` focuses the composer, as on the wide board.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "n" || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (
        el?.closest("input, textarea, select, [contenteditable], [role=dialog]")
      ) {
        return;
      }
      if (!composerRef.current) return;
      e.preventDefault();
      composerRef.current.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // --- Derived overlays -----------------------------------------------------

  // Opened on a todo that's still saving, they follow it to its real id
  // when its create returns, rather than closing.
  const detailTodo = detailId
    ? (todos.find((t) => t.id === savedTodoId(detailId) && !t.completed) ??
      null)
    : null;
  const menuTodo = menuId
    ? (todos.find((t) => t.id === savedTodoId(menuId)) ?? null)
    : null;

  // Close the detail if its todo goes away (deleted elsewhere, or done).
  useEffect(() => {
    if (detailId && !todosLoading && !detailTodo) setDetailId(null);
  }, [detailId, detailTodo, todosLoading]);

  /** A failed load: what didn't load, and Try again. */
  const loadError = (what: string, retry: () => unknown, fetching: boolean) => (
    <div className="mx-5 mt-7" role="alert">
      <p className="font-n-display text-n-phone-title text-n-ink">
        Couldn’t load your {what}.
      </p>
      <button
        type="button"
        onClick={() => retry()}
        disabled={fetching}
        className="-ml-2 mt-2 min-h-11 cursor-pointer rounded-n-chip px-2 text-n-phone-action text-n-ink-muted n-focus"
      >
        {fetching ? "Trying again…" : "Try again"}
      </button>
    </div>
  );

  const renderRows = (listId: string | undefined, page: PageKey | null) => {
    const rows = listId ? drag.ordered(listId, rowsFor(listId)) : EMPTY;
    if (loading) {
      return (
        <p
          className="mx-5 mt-7 text-n-phone-secondary text-n-ink-muted"
          aria-live="polite"
        >
          {APP_COPY.loading}
        </p>
      );
    }
    if (listsFailed) return loadError("lists", refetchLists, listsFetching);
    if (error) return loadError("todos", refetch, isFetching);
    if (!listId || rows.length === 0) return renderEmpty(page);
    return (
      <ViewBoundary view="phone-list" resetKey={todos} className="px-5">
        <PhoneRows
          listId={listId}
          rows={rows}
          drag={drag.drag}
          settleFrom={drag.settleFrom(listId)}
          animate={reducedMotion !== "reduce"}
          subtasksOf={subtasksOf}
          checked={actions.checked}
          collapsing={actions.collapsing}
          highlightedId={menuId}
          sweepList={page === "today" || page === "thisWeek" ? page : undefined}
          now={now}
          timeZone={timeZone}
          sweepTimeZone={sweepTimeZone}
          onCheck={actions.complete}
          onOpen={(t) => {
            if (!drag.justDragged.current) setDetailId(t.id);
          }}
          onMenu={(t) => setMenuId(t.id)}
        />
      </ViewBoundary>
    );
  };

  /** Written empty states: "Nothing today." and "4 waiting in this week →". */
  function renderEmpty(kind: PageKey | null) {
    const time = kind === "today" || kind === "thisWeek" ? kind : null;
    const nextKind = time ? EMPTY_NEXT[time] : undefined;
    const waiting = nextKind ? rowsFor(byKind[nextKind]?.id).length : 0;
    return (
      // Where the first row would sit (PhoneRows' top), the link under the
      // line's words.
      <div className="px-5 pt-2 pb-7 text-n-ink-muted">
        <EmptyLine text={EMPTY_COPY[time ?? "list"]} density="phone" />
        {nextKind && waiting > 0 && (
          <button
            type="button"
            onClick={() => goTo(BOARD_TIME_KINDS.indexOf(nextKind))}
            className="mx-auto flex w-fit min-h-11 cursor-pointer items-center gap-1 rounded-n-chip px-0.5 text-n-phone-secondary text-n-ink-muted n-focus"
          >
            {waitingIn(waiting, nextKind)}
            <ArrowRight size={15} aria-hidden="true" />
          </button>
        )}
      </div>
    );
  }

  const collection = collectionId
    ? collections.find((l) => l.id === collectionId)
    : undefined;
  // A collection deleted elsewhere drops back to the index. Only once it's
  // been seen: a just-created list isn't in the cache until the refetch.
  const seenCollection = useRef<string | null>(null);
  useEffect(() => {
    if (collection) seenCollection.current = collection.id;
    else if (collectionId && seenCollection.current === collectionId) {
      seenCollection.current = null;
      setCollectionId(null);
    }
  }, [collection, collectionId]);

  const addList = () => {
    const name = newList.trim();
    if (!name) return;
    setNewList("");
    const last = collections[collections.length - 1];
    createList.mutate(
      { name, position: generateKeyBetween(last?.position ?? null, null) },
      // Open the new list, as tapping it would.
      { onSuccess: (created) => setCollectionId(created.id) },
    );
  };

  const renderPage = (key: PageKey) => {
    if (key === "done") {
      return (
        <DonePage
          loading={loading}
          todos={todos}
          listName={listName}
          listInSentence={listInSentence}
          timeZone={timeZone}
          onRestore={actions.restore}
        />
      );
    }
    if (key === "lists") {
      if (collection) {
        const count = rowsFor(collection.id).length;
        return (
          <>
            <BackButton label="Lists" onClick={() => setCollectionId(null)} />
            <ListMasthead
              // A new field for each list, so a rename never carries over.
              key={collection.id}
              name={collection.name}
              subline={plural(count, "todo")}
              onRename={(name) =>
                updateList.mutate({ id: collection.id, input: { name } })
              }
              onDelete={() => {
                // Back to Lists at once; the list hides there with Undo.
                setCollectionId(null);
                actions.destroyList(collection);
              }}
            />
            {renderRows(collection.id, null)}
          </>
        );
      }
      // No lists to show, and no New list on its own: that would read as
      // an account with every list deleted.
      if (listsFailed) {
        return (
          <>
            <Masthead title="Lists" subline={null} />
            {loadError("lists", refetchLists, listsFetching)}
          </>
        );
      }
      return (
        <>
          <Masthead
            title="Lists"
            subline={mastheadSubline(
              "lists",
              collections.length,
              now,
              timeZone,
            )}
          />
          <ul
            ref={listsRef}
            data-list-group={PHONE_LIST_GROUP}
            className="relative pt-1.5"
          >
            <ListDropGap
              drag={listDrag.drag}
              group={PHONE_LIST_GROUP}
              animate={reducedMotion !== "reduce"}
              inset="inset-x-3 inset-y-1"
            />
            {collections.map((list, index) => (
              <ListPageRow
                key={list.id}
                list={list}
                index={index}
                count={rowsFor(list.id).length}
                drag={listDrag.drag}
                animate={reducedMotion !== "reduce"}
                onOpen={(l) => {
                  // The click that ends a pointer drag isn't a tap.
                  if (!listDrag.justDragged.current) setCollectionId(l.id);
                }}
              />
            ))}
          </ul>
          <label className="flex items-center gap-2.5 px-5 py-4 text-n-ink-muted">
            <Plus size={18} aria-hidden="true" className="shrink-0" />
            <span className="sr-only">New list name</span>
            <input
              value={newList}
              onChange={(e) => setNewList(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addList();
                }
              }}
              enterKeyHint="done"
              placeholder="New list"
              className="-ml-2 min-w-0 flex-1 rounded-n-chip bg-transparent px-2 py-0 font-n-display text-n-phone-title text-n-ink n-focus placeholder:text-n-ink-muted"
            />
          </label>
        </>
      );
    }
    const listId = byKind[key]?.id;
    return (
      <>
        <Masthead
          title={PAGES.find((p) => p.key === key)?.label}
          subline={mastheadSubline(key, rowsFor(listId).length, now, timeZone)}
          banner={
            key === "today" &&
            overnight.text && (
              <OvernightPill
                text={overnight.text}
                onSee={() => goTo(BOARD_TIME_KINDS.indexOf(overnight.seeKind))}
                onDismiss={overnight.dismiss}
              />
            )
          }
        />
        {renderRows(listId, key)}
      </>
    );
  };

  return (
    <div className="fixed inset-x-0 top-[var(--n-offline-inset,0px)] bottom-0 z-10 bg-n-canvas font-n-text text-n-ink antialiased">
      <div className="mx-auto flex h-full max-w-[42rem] flex-col">
        <div className="flex min-h-14 shrink-0 items-center pt-[max(0.75rem,env(safe-area-inset-top,0px))] pr-4 pl-5">
          <nav
            ref={switcherRef}
            aria-label="Lists"
            onKeyDown={onNavKey}
            className="flex min-w-0 flex-1 items-center gap-1"
          >
            <div
              ref={navRef}
              className="relative flex min-w-0 flex-1 items-center gap-3 overflow-x-auto min-[24rem]:gap-4 [scrollbar-width:none]"
            >
              {PAGES.slice(0, DONE_PAGE).map((p, i) => {
                const active = i === pageIndex;
                return (
                  <button
                    key={p.key}
                    type="button"
                    data-page-button
                    data-page-tab
                    aria-current={active ? "page" : undefined}
                    aria-controls={`phone-page-${p.key}`}
                    onClick={() => {
                      if (p.key === "lists" && active) setCollectionId(null);
                      goTo(i);
                    }}
                    className={`n-hit h-11 shrink-0 cursor-pointer rounded-n-chip px-0 text-n-phone-switcher whitespace-nowrap n-focus transition-colors duration-(--n-duration-fast) ${
                      active ? "text-n-ink" : "text-n-ink-muted"
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
              <span
                ref={indicatorRef}
                aria-hidden="true"
                className="pointer-events-none absolute bottom-0 left-0 h-0.5 bg-n-brand"
              />
            </div>
            {/* Done: the last page, after Lists when swiping and tabbing. */}
            <button
              type="button"
              data-page-button
              aria-label="Done"
              aria-current={pageIndex === DONE_PAGE ? "page" : undefined}
              aria-controls="phone-page-done"
              onClick={() => goTo(DONE_PAGE)}
              className="flex size-11 cursor-pointer items-center justify-center rounded-full n-focus"
            >
              <span
                className={`flex size-[1.875rem] items-center justify-center rounded-full transition-colors duration-(--n-duration-fast) ${
                  pageIndex === DONE_PAGE
                    ? "bg-n-brand text-n-brand-ink"
                    : "bg-n-fill text-n-ink-muted"
                }`}
              >
                <Check size={16} strokeWidth={3} aria-hidden="true" />
              </span>
            </button>
          </nav>
          <AccountSheet
            open={account}
            onOpen={() => setAccount(true)}
            onClose={() => setAccount(false)}
            onSettings={() => {
              setAccount(false);
              setSettings(true);
            }}
            onFeedback={
              canSendFeedback
                ? () => {
                    setAccount(false);
                    setFeedback(true);
                  }
                : undefined
            }
          />
        </div>

        <DndContext
          sensors={drag.sensors}
          // Pages scroll up and down under a drag; the pager never swipes.
          autoScroll={{ threshold: { x: 0, y: 0.2 } }}
          {...routeDrag(listDrag.handlers, drag.handlers)}
        >
          <div
            ref={pagerRef}
            onScroll={onPagerScroll}
            onPointerDown={releaseScroll}
            onWheel={releaseScroll}
            onScrollEnd={releaseScroll}
            data-phone-ready={loading || !hydrated ? undefined : ""}
            // Nothing to swipe to while loading, and a scroller with nothing
            // focusable in it is a dead end for the keyboard.
            className={`flex min-h-0 flex-1 snap-x snap-mandatory overflow-y-hidden overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${
              loading ? "overflow-x-hidden" : "overflow-x-auto"
            }`}
          >
            {PAGES.map((p, i) => (
              <section
                key={p.key}
                id={`phone-page-${p.key}`}
                aria-label={p.label}
                inert={i !== pageIndex}
                className="h-full w-full shrink-0 snap-start snap-always overflow-y-auto overscroll-y-contain pb-40 [scrollbar-width:none]"
              >
                {renderPage(p.key)}
              </section>
            ))}
          </div>
        </DndContext>
      </div>

      {currentListId && !detailTodo && (
        <Composer
          currentListId={currentListId}
          targets={targets}
          timeZone={timeZone}
          onView={goToList}
          textareaRef={composerRef}
        />
      )}

      <ContextMenu
        todo={menuTodo}
        where={menuTodo ? listName(menuTodo.listId) : ""}
        listKind={
          lists?.find((l) => l.id === menuTodo?.listId)?.systemKind ?? null
        }
        moveTargets={targets.filter((t) => t.id !== menuTodo?.listId)}
        onClose={() => setMenuId(null)}
        onMove={actions.move}
        onTogglePin={actions.togglePin}
        onDelete={actions.destroy}
      />

      <DetailSheet
        todo={detailTodo}
        subtasks={detailTodo ? subtasksOf(detailTodo.id) : EMPTY}
        listTargets={targets}
        listName={listName}
        listInSentence={listInSentence}
        timeZone={timeZone}
        actions={actions}
        onClose={() => setDetailId(null)}
      />

      <SettingsScreen open={settings} onClose={() => setSettings(false)} />
      {canSendFeedback && (
        <FeedbackDialog
          open={feedback}
          onClose={() => setFeedback(false)}
          variant="sheet"
        />
      )}
    </div>
  );
}
