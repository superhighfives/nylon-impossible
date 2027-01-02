import { ContextMenu } from "@base-ui/react/context-menu";
import { useDroppable } from "@dnd-kit/core";
import { Check, Eye, EyeOff, Plus } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { RAISED } from "@/components/ui/styles";
import type { SerializedList } from "@/types/database";
import { MENU_ITEM, MENU_POPUP } from "./Column";
import { NewListPopover } from "./NewListPopover";
import {
  isListDrag,
  type ListDrag,
  ListDropGap,
  type ListSettle,
  useListEntry,
  useListSettle,
} from "./useListDrag";

/** Droppable ids for sidebar entries, distinct from column ids. */
export const sidebarDropId = (listId: string) => `side:${listId}`;

/** The Lists group, as a list drag names it (`data-list-group`). */
export const SIDEBAR_LIST_GROUP = "sidebar";

/** The entries' type, which the eye's row matches to line up. */
const ENTRY_TEXT = "text-n-wide-action";

/** A sidebar entry, less its text colour: each sets one, so none compete. */
const ENTRY = `relative flex h-9 w-full cursor-pointer items-center gap-2 rounded-[0.5rem] px-2.5 text-left ${ENTRY_TEXT} n-focus-soft transition-colors duration-(--n-duration-fast) pointer-fine:hover:bg-n-surface`;

/**
 * The 3px ink bar on the left edge: the column the selection is in. Ink, not
 * yellow — yellow on white is about 1.3:1, under the 3:1 an indicator needs.
 */
function SelectionBar({ on }: { on: boolean }) {
  if (!on) return null;
  return (
    <span
      aria-hidden="true"
      data-selection-bar
      className="absolute top-1.5 bottom-1.5 -left-2.5 w-[3px] rounded-full bg-n-ink"
    />
  );
}

/**
 * One list in the sidebar: a button that also accepts a dropped todo. While
 * a todo is dragged over it, it fills, so the drop target is unmistakable.
 * Your lists' entries also drag, to reorder them (`reorder`): the whole
 * entry, with no handle. The time lists' don't.
 * Your lists' entries have a right-click menu with Hide column (or Show
 * column); a hidden list's entry stays in place, muted, with its count. An
 * eye just before the count does the same: closed and always there when
 * hidden; on hover (or focus) of the entry, open or closed as it stands. Its
 * space is always kept, so the count doesn't move.
 *
 * The eye can't sit inside the entry (a button in a button), so it lies over
 * the space the entry keeps for it, after the entry in the DOM so it's on
 * top. It isn't a Tab stop: Tab moves between the board's sections, and the
 * keyboard reaches Hide column and Show column through the palette. An
 * invisible copy of the count lines it up. Both sit in the menu's trigger,
 * so right-clicking the eye opens the menu too.
 */
function ListEntry({
  list,
  count,
  current,
  strong,
  onSelect,
  onToggleColumn,
  reorder,
}: {
  list: SerializedList;
  count: number;
  /** The selection is in this list's column: the ink bar. */
  current: boolean;
  /** The time lists read heavier than your own. */
  strong?: boolean;
  onSelect: (list: SerializedList) => void;
  /** Your lists only: hide its column, or show it again. */
  onToggleColumn?: (list: SerializedList) => void;
  /** Your lists only: where it is in the group, and the drag under way. */
  reorder?: { index: number; drag: ListDrag | null; animate: boolean };
}) {
  const { setNodeRef, isOver, active } = useDroppable({
    id: sidebarDropId(list.id),
    data: { listId: list.id },
  });
  const entry = useListEntry({
    id: list.id,
    group: SIDEBAR_LIST_GROUP,
    index: reorder?.index ?? -1,
    drag: reorder?.drag ?? null,
    animate: reorder?.animate ?? false,
    disabled: !reorder,
  });
  // A todo, not a list being reordered, fills the entry it's over.
  const dropping = isOver && !!active && !isListDrag(active);
  const hidden = list.columnHidden;
  const button = (
    <button
      type="button"
      data-sidebar-list={list.id}
      data-sidebar-nav
      data-column-hidden={hidden ? "" : undefined}
      aria-describedby={`sidebar-count-${list.id}`}
      aria-keyshortcuts={reorder ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
      {...entry.listeners}
      onClick={() => onSelect(list)}
      className={`${ENTRY} ${strong ? "font-semibold" : ""} ${
        dropping
          ? "bg-n-brand text-n-brand-ink"
          : `${hidden ? "text-n-ink-muted" : "text-n-ink"} ${
              // The eye lies over the entry, so the whole row's hover lights
              // it: over the eye, the entry itself isn't hovered.
              onToggleColumn
                ? "pointer-fine:group-hover/entry:bg-n-surface"
                : ""
            }`
      }`}
    >
      <SelectionBar on={current} />
      <span className="min-w-0 flex-1 truncate">{list.name}</span>
      {onToggleColumn && (
        <span aria-hidden="true" data-eye-space className="size-6 shrink-0" />
      )}
      {/* The name is what's visible ("Groceries"); the count is read as
          its description ("4 todos"). */}
      <span
        aria-hidden="true"
        className={`font-normal tabular-nums ${dropping ? "" : "text-n-ink-muted"}`}
      >
        {count}
      </span>
      <span id={`sidebar-count-${list.id}`} hidden>
        {count} {count === 1 ? "todo" : "todos"}
        {hidden ? ", column hidden" : ""}
      </span>
    </button>
  );
  const eye = onToggleColumn ? (
    <span
      className={`pointer-events-none absolute inset-y-0 right-2.5 flex items-center gap-2 ${ENTRY_TEXT}`}
    >
      <button
        type="button"
        data-column-eye={list.id}
        tabIndex={-1}
        aria-label={hidden ? "Show column" : "Hide column"}
        aria-describedby={`sidebar-eye-${list.id}`}
        onClick={() => onToggleColumn(list)}
        className={`pointer-events-auto flex size-6 cursor-pointer items-center justify-center rounded-n-chip n-focus-soft transition-opacity duration-(--n-duration-fast) pointer-fine:hover:text-n-ink ${
          dropping ? "text-n-brand-ink" : "text-n-ink-muted"
        } ${
          hidden
            ? ""
            : "pointer-fine:opacity-0 pointer-fine:group-hover/entry:opacity-100 pointer-fine:group-has-[:focus-visible]/entry:opacity-100"
        }`}
      >
        {hidden ? (
          <EyeOff size={15} aria-hidden="true" />
        ) : (
          <Eye size={15} aria-hidden="true" />
        )}
      </button>
      <span aria-hidden="true" className="invisible font-normal tabular-nums">
        {count}
      </span>
    </span>
  ) : null;
  return (
    <li
      ref={(el) => {
        setNodeRef(el);
        entry.ref(el);
      }}
      data-list-entry={reorder ? list.id : undefined}
      data-lifted={entry.lifted ? "" : undefined}
      style={entry.style && { ...entry.style, ...entry.card }}
      className={`group/entry relative ${
        entry.lifted ? `${RAISED} n-lifted z-10` : ""
      }`}
    >
      {onToggleColumn ? (
        <ContextMenu.Root>
          <ContextMenu.Trigger>
            {button}
            {eye}
          </ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Positioner className="z-50">
              <ContextMenu.Popup className={MENU_POPUP}>
                <ContextMenu.Item
                  className={MENU_ITEM}
                  onClick={() => onToggleColumn(list)}
                >
                  {hidden ? "Show column" : "Hide column"}
                </ContextMenu.Item>
              </ContextMenu.Popup>
            </ContextMenu.Positioner>
          </ContextMenu.Portal>
        </ContextMenu.Root>
      ) : (
        button
      )}
      {eye && (
        <span id={`sidebar-eye-${list.id}`} hidden>
          {list.name}
        </span>
      )}
    </li>
  );
}

const TIME_PLACEHOLDERS = ["Today", "This week", "Someday"];

/**
 * The wide sidebar: the wordmark; Today, This week and Someday with counts;
 * a "Lists" heading, your lists and New list; then Done, Settings, Send
 * feedback (admins) and Keyboard shortcuts. Every list is a drop target,
 * and your lists drag into a new order (⌥↑ and ⌥↓ from the keyboard).
 *
 * Every list you haven't hidden, and Done, are columns on the board, so an
 * entry scrolls to its column rather than opening it; a hidden list's entry
 * brings its column back first. The ink bar marks the column the selection
 * is in.
 */
export function Sidebar({
  timeLists,
  collections,
  countFor,
  selectionColumn,
  doneCount,
  onTimeList,
  onCollection,
  onToggleColumn,
  onCreateList,
  onDone,
  onSettings,
  onShortcuts,
  onFeedback,
  loading = false,
  listsFailed = false,
  keySection,
  listDrag = null,
  listSettle = null,
  animate = false,
}: {
  timeLists: SerializedList[];
  collections: SerializedList[];
  countFor: (listId: string) => number;
  /** The column the selection is in: a list id, `done`, or none. */
  selectionColumn: string | null;
  doneCount: number;
  onTimeList: (list: SerializedList) => void;
  onCollection: (list: SerializedList) => void;
  /** Hide or show one of your lists' columns, from its right-click menu. */
  onToggleColumn?: (list: SerializedList) => void;
  onCreateList: (name: string) => void;
  onDone: () => void;
  onSettings: () => void;
  onShortcuts: () => void;
  /** Shown only when set — the caller passes it for admins. */
  onFeedback?: () => void;
  /** Lists haven't arrived: draw the time lists as placeholders. */
  loading?: boolean;
  /**
   * Lists failed to load: no lists, and no New list on its own, which would
   * read as an account with every list deleted. The board says what failed.
   */
  listsFailed?: boolean;
  /**
   * The board's keyboard is on the sidebar (`on`, the sidebar itself
   * focused) or in it (`in`, an entry). Marks it for the outline.
   */
  keySection?: "on" | "in";
  /** Your lists being dragged into a new order (`useListDrag`). */
  listDrag?: ListDrag | null;
  /** Where your lists were at a drop, to ease from. */
  listSettle?: ListSettle | null;
  /** False under reduced motion. */
  animate?: boolean;
}) {
  const listsRef = useRef<HTMLUListElement>(null);
  useListSettle(listsRef, listSettle);
  return (
    // Focusable itself, for the keyboard on its section. Its contents
    // scroll inside it, so the outline stays put.
    <aside
      aria-label="Sidebar"
      tabIndex={-1}
      data-key-section={keySection}
      className="n-section-outline relative flex w-60 shrink-0 flex-col border-r border-n-hairline outline-none"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-7 overflow-y-auto px-5 pt-7 pb-5 [scrollbar-width:thin]">
        <p className="m-0 px-2.5 font-n-display text-n-wide-wordmark text-n-ink">
          Nylon
        </p>
        {!listsFailed && (
          <nav aria-label="Lists">
            <ul className="flex flex-col gap-0.5">
              {/* Before the lists arrive the time lists are already known by
                name, so they hold their place (not focusable; the columns
                say "Getting your lists…"). */}
              {loading &&
                timeLists.length === 0 &&
                TIME_PLACEHOLDERS.map((name) => (
                  <li
                    key={name}
                    aria-hidden="true"
                    data-skeleton-entry
                    className="flex h-9 items-center gap-2 px-2.5 text-n-wide-control text-n-ink"
                  >
                    <span className="min-w-0 flex-1 truncate">{name}</span>
                    <span className="h-2.5 w-3 rounded-n-chip bg-n-fill motion-safe:animate-pulse" />
                  </li>
                ))}
              {timeLists.map((list) => (
                <ListEntry
                  key={list.id}
                  list={list}
                  count={countFor(list.id)}
                  current={selectionColumn === list.id}
                  strong
                  onSelect={onTimeList}
                />
              ))}
            </ul>
            <h2 className="mt-[1.125rem] mb-1.5 ml-2.5 text-n-wide-group-label text-n-ink-muted">
              Lists
            </h2>
            {/* Your lists reorder by dragging, among themselves: the time
                lists above are another group, so nothing lands among them. */}
            <ul
              ref={listsRef}
              data-list-group={SIDEBAR_LIST_GROUP}
              className="relative flex flex-col gap-0.5"
            >
              <ListDropGap
                drag={listDrag}
                group={SIDEBAR_LIST_GROUP}
                animate={animate}
              />
              {collections.map((list, index) => (
                <ListEntry
                  key={list.id}
                  list={list}
                  count={countFor(list.id)}
                  current={selectionColumn === list.id}
                  onSelect={onCollection}
                  onToggleColumn={onToggleColumn}
                  reorder={{ index, drag: listDrag, animate }}
                />
              ))}
              <li>
                <NewListPopover
                  side="right"
                  onCreate={onCreateList}
                  trigger={
                    <button
                      type="button"
                      data-sidebar-nav
                      aria-keyshortcuts="Shift+N"
                      className={`${ENTRY} text-n-ink-muted`}
                    >
                      <Plus size={15} aria-hidden="true" className="shrink-0" />
                      New list
                    </button>
                  }
                />
              </li>
            </ul>
          </nav>
        )}
        <nav aria-label="More" className="mt-auto flex flex-col gap-0.5">
          <SidebarButton
            onClick={onDone}
            describedBy="sidebar-done-count"
            item="done"
          >
            <SelectionBar on={selectionColumn === "done"} />
            <Check
              size={15}
              strokeWidth={2.4}
              aria-hidden="true"
              className="shrink-0"
            />
            <span className="flex-1">Done</span>
            {/* Not a false "0" before the todos arrive. */}
            {loading ? (
              <span
                aria-hidden="true"
                className="h-2.5 w-3 rounded-n-chip bg-n-fill motion-safe:animate-pulse"
              />
            ) : (
              <span aria-hidden="true" className="font-normal tabular-nums">
                {doneCount}
              </span>
            )}
            <span id="sidebar-done-count" hidden>
              {doneCount} {doneCount === 1 ? "todo" : "todos"}
            </span>
          </SidebarButton>
          <SidebarButton onClick={onSettings}>Settings</SidebarButton>
          {onFeedback && (
            <SidebarButton onClick={onFeedback} keyShortcut="f">
              <span className="flex-1">Send feedback</span>
              <span
                aria-hidden="true"
                className="font-n-text text-n-wide-caption"
              >
                f
              </span>
            </SidebarButton>
          )}
          <SidebarButton onClick={onShortcuts} keyShortcut="?">
            <span className="flex-1">Keyboard shortcuts</span>
            <span
              aria-hidden="true"
              className="font-n-text text-n-wide-caption"
            >
              ?
            </span>
          </SidebarButton>
        </nav>
      </div>
    </aside>
  );
}

function SidebarButton({
  onClick,
  describedBy,
  keyShortcut,
  item,
  children,
}: {
  onClick: () => void;
  describedBy?: string;
  keyShortcut?: string;
  /** Names a column item for the keyboard: `done`. */
  item?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-sidebar-nav
      data-sidebar-item={item}
      aria-describedby={describedBy}
      aria-keyshortcuts={keyShortcut}
      onClick={onClick}
      className={`${ENTRY} text-n-ink`}
    >
      {children}
    </button>
  );
}
