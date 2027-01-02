import { Menu } from "@base-ui/react/menu";
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { APP_COPY } from "@nylon-impossible/shared";
import type { SweepList } from "@nylon-impossible/shared/sweep-move";
import { ArrowRight, Ellipsis } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { EmptyLine } from "@/components/phone/EmptyLine";
import {
  SelectionBar,
  TodoRow,
  type TodoRowProps,
} from "@/components/phone/TodoRow";
import { ICON_BUTTON, SUBLINE } from "@/components/ui/styles";
import { ViewBoundary } from "@/components/ViewBoundary";
import { columnPart } from "@/lib/dragOrder";
import type { TodoWithUrls } from "@/types/database";
import { SkeletonRows } from "./Skeleton";
import { type Settle, settleRows, settleTiming } from "./settle";
import { isListDrag } from "./useListDrag";

/**
 * The rows beside the open sheet: all but the selected one recede, and the
 * selected row's fill runs on under the sheet's edge (a copy of the fill,
 * offset by the overlap, so its text keeps its width), so the row and the
 * sheet read as joined.
 */
const SHEET_ROWS =
  "[&_[data-row-container]]:transition-[color,background-color,opacity] [&_[data-row-container]:not([data-selected])]:opacity-(--n-sheet-recede) [&_[data-row-container][data-selected]]:shadow-[var(--n-sheet-overlap)_0_0_var(--n-color-fill)]";

/** Droppable ids for columns, distinct from sidebar entries. */
export const columnDropId = (listId: string) => `col:${listId}`;

/**
 * A click that landed on a column's empty space, not on a row, a control
 * or a field: it focuses the column without picking a todo.
 */
export function isColumnBackground(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    !target.closest(
      'a, button, input, textarea, select, [contenteditable], [role="menu"], [role="dialog"], [data-row-container], [data-row-id], li',
    )
  );
}

/** Where a drag's gap opens: its slot, and its top in the drop area. */
export interface DropGap {
  listId: string;
  /** The slot among the column's other rows, clamped to the todo's tier. */
  index: number;
  /** Offset from the top of the column's row list (`data-drop-area`), in px. */
  top: number;
}

/** A row lifted by a pointer or a finger, which the columns part around. */
export interface LiftDrag {
  /** The column it was lifted from, and its index among the rows there. */
  listId: string;
  from: number;
  /** Its height: the gap's, and how far the rows part. */
  height: number;
  /** The one gap on the board; null over Done, the sidebar or nothing. */
  gap: DropGap | null;
}

/** Rows parting around a drag: they slide, unless motion is reduced. */
const PART_TRANSITION =
  "transform var(--n-duration-fast) var(--n-ease-out-strong)";

type RowCallbacks = Pick<
  TodoRowProps,
  | "now"
  | "timeZone"
  | "sweepTimeZone"
  | "onCheck"
  | "onOpen"
  | "onMenu"
  | "onSelect"
>;

/** Done's tint: the only column with a style of its own. */
export const TINTED = "bg-n-surface";

/**
 * Every column's width: a third of the board (`main`, the size container),
 * so the three time lists fill it, from the board tokens' minimum to their
 * maximum. It follows the window only, never the column count or the open
 * sheet, so columns don't squeeze: the board is one row that scrolls
 * sideways when they don't all fit.
 */
export const COLUMN_WIDTH =
  "w-[clamp(var(--n-board-column-min-width),calc(100cqi/3),var(--n-board-column-max-width))] shrink-0";

/**
 * A column's side padding: 24px on the left, and the sheet's overlap on the
 * right, open or not. The sheet only ever covers that padding, so opening a
 * todo never rewraps the column's text (principle 8).
 */
export const COLUMN_PADDING = "pl-6 pr-(--n-sheet-overlap)";

/**
 * A column header's height. Anything that stands in for a column (the lists
 * error) uses it too, so what's below starts where a column's todos would.
 */
export const COLUMN_HEAD_HEIGHT = "h-[10.5rem]";

/** Behind the open sheet, the column recedes; its selected row doesn't. */
const RECEDE = "opacity-(--n-sheet-recede)";

/**
 * A focused column head. A click on the column's empty space focuses it so
 * the keys know which column you're in, and the keys put the keyboard on it.
 * Neither shows anything here: the section's outline already says where the
 * keyboard is (States, "Column head"), and draws in forced colours too.
 */
const HEAD_FOCUS = "outline-none";

/** A menu's popup and items: the column's ⋯ menu, the sidebar's right-click. */
export const MENU_POPUP =
  "min-w-44 overflow-clip rounded-[0.875rem] bg-n-canvas text-n-ink shadow-[0_10px_30px_color-mix(in_srgb,black_14%,transparent)] outline-none transition-opacity duration-(--n-duration-fast) data-ending-style:opacity-0 data-starting-style:opacity-0 dark:bg-n-fill";

export const MENU_ITEM =
  "flex h-10 w-full cursor-pointer items-center border-t border-n-hairline px-3.5 text-left text-n-wide-body outline-none first:border-t-0 data-highlighted:bg-[color-mix(in_srgb,currentColor_12%,transparent)]";

/**
 * A column's title and subline on the shared baseline. Your lists' titles
 * rename in place (Enter or blur saves, Esc cancels) and carry a ⋯ menu:
 * Rename, Hide column, Copy list ID and Delete list. There's no ×: a hidden list's column
 * comes back from the sidebar.
 */
export function ColumnHeader({
  listId,
  title,
  subline,
  muted = false,
  icon,
  banner,
  onRename,
  onHide,
  onCopyId,
  onDelete,
  onMenuClosed,
  sheetOpen = false,
}: {
  listId: string;
  title: string;
  subline: string;
  /** Done's title reads like a subline: it's the resting state. */
  muted?: boolean;
  /**
   * Your list's column: marks it as a list at the start of the subline, as
   * the open todo's sheet marks a todo. Today and the others have none.
   */
  icon?: ReactNode;
  /**
   * Today's overnight pill. Every column keeps its space (two lines, 20px
   * clear of the title) whether or not it's showing, so titles don't move.
   * A list's two-line title rises into it: the slot is the part of the
   * header that gives way, never the title or the subline.
   */
  banner?: ReactNode;
  onRename?: (name: string) => void;
  /** Your list's column: Hide column, which takes it off the board. */
  onHide?: () => void;
  /** Your list's column: Copy list ID, for the personal API. */
  onCopyId?: () => void;
  onDelete?: () => void;
  /**
   * The ⋯ menu closed; `item` when an item it ran took focus on (Rename,
   * Hide column, Delete list). True when the caller put the keyboard back
   * itself, as the board does after its keys open the menu.
   */
  onMenuClosed?: (item: boolean) => boolean;
  /** The column's todo is open: clear of the sheet, and receded. */
  sheetOpen?: boolean;
}) {
  const [renaming, setRenamingState] = useState(false);
  // Set once Enter, Esc or blur has finished a rename, so the blur that
  // follows the field unmounting doesn't save twice.
  const finished = useRef(false);
  const fromMenu = useRef(false);
  // Hide column waits for the menu to close: it holds focus until then, and
  // the keyboard is handed to the column before this one.
  const hideOnClose = useRef(false);
  const setRenaming = (on: boolean) => {
    finished.current = !on;
    setRenamingState(on);
  };
  const titleButton = useRef<HTMLButtonElement>(null);
  const headingId = `column-${listId}-title`;
  const titleClass = `font-n-display text-n-wide-display ${
    muted ? "text-n-ink-muted" : "text-n-ink"
  }`;

  const finish = (name: string | null) => {
    if (finished.current) return;
    setRenaming(false);
    fromMenu.current = false;
    const next = name?.replace(/\s+/g, " ").trim();
    if (next && next !== title) onRename?.(next);
    // Back to the title, unless the rename ended by moving on (Tab, a click).
    requestAnimationFrame(() => {
      const at = document.activeElement;
      if (!at || at === document.body) titleButton.current?.focus();
    });
  };

  return (
    <header
      className={`relative flex ${COLUMN_HEAD_HEIGHT} shrink-0 flex-col justify-end pb-[1.125rem] transition-opacity ${COLUMN_PADDING} ${
        sheetOpen ? RECEDE : ""
      }`}
    >
      <div
        data-banner-slot
        className="mb-5 flex h-[2.75rem] min-h-0 min-w-0 flex-col justify-end"
      >
        {banner}
      </div>
      <div className="flex shrink-0 items-end">
        <h2
          id={headingId}
          tabIndex={-1}
          data-column-head={listId}
          className={`m-0 -mx-1 line-clamp-2 min-w-0 flex-1 rounded-n-chip px-1 wrap-break-word ${HEAD_FOCUS} ${titleClass}`}
        >
          {renaming ? (
            <input
              // biome-ignore lint/a11y/noAutofocus: opened by an explicit rename
              autoFocus
              defaultValue={title}
              aria-label="List name"
              onFocus={(e) => e.currentTarget.select()}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  finish(e.currentTarget.value);
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  finish(null);
                }
              }}
              onBlur={(e) => finish(e.currentTarget.value)}
              className={`-mx-1 w-[calc(100%+0.5rem)] rounded-n-chip bg-n-fill px-1 outline-none ${titleClass}`}
            />
          ) : onRename ? (
            <button
              ref={titleButton}
              type="button"
              aria-description="Rename"
              onClick={() => setRenaming(true)}
              // A button is one box to the heading's clamp, so it clamps
              // its own lines.
              className="-mx-1 line-clamp-2 max-w-full cursor-text rounded-n-chip px-1 text-left n-focus-soft pointer-fine:hover:bg-n-fill"
            >
              {title}
            </button>
          ) : (
            title
          )}
        </h2>
      </div>
      {/* In the header's top corner, so the title keeps the column's full
          width: a list name at 40px doesn't fit beside a button. */}
      <div className="absolute top-3 right-(--n-sheet-overlap) flex items-center gap-0.5">
        {onDelete && (
          <Menu.Root
            onOpenChange={(open) => {
              if (open) fromMenu.current = false;
            }}
            onOpenChangeComplete={(open) => {
              if (open || !hideOnClose.current) return;
              hideOnClose.current = false;
              onHide?.();
            }}
          >
            <Menu.Trigger
              aria-label={`${title} options`}
              aria-keyshortcuts="."
              data-column-menu={listId}
              className={ICON_BUTTON}
            >
              <Ellipsis size={16} aria-hidden="true" />
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Positioner align="end" sideOffset={4} className="z-50">
                <Menu.Popup
                  finalFocus={() => {
                    const item = fromMenu.current;
                    return !(onMenuClosed?.(item) ?? false) && !item;
                  }}
                  className={MENU_POPUP}
                >
                  {onRename && (
                    <Menu.Item
                      className={MENU_ITEM}
                      onClick={() => {
                        fromMenu.current = true;
                        setRenaming(true);
                      }}
                    >
                      Rename
                    </Menu.Item>
                  )}
                  {onHide && (
                    <Menu.Item
                      className={MENU_ITEM}
                      onClick={() => {
                        // The column leaves, so the keyboard goes to the
                        // one before it, not back to this menu's button.
                        fromMenu.current = true;
                        hideOnClose.current = true;
                      }}
                    >
                      Hide column
                    </Menu.Item>
                  )}
                  {onCopyId && (
                    <Menu.Item className={MENU_ITEM} onClick={onCopyId}>
                      Copy list ID
                    </Menu.Item>
                  )}
                  <Menu.Item
                    className={`${MENU_ITEM} text-n-destructive`}
                    onClick={() => {
                      // The column leaves; the one before it takes the
                      // keyboard (`deleteList`).
                      fromMenu.current = true;
                      onDelete();
                    }}
                  >
                    Delete list
                  </Menu.Item>
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        )}
      </div>
      <p data-subline className={SUBLINE}>
        {icon}
        <span className="truncate">{subline}</span>
      </p>
    </header>
  );
}

/**
 * A row a pointer or a finger can pick up from anywhere except its checkbox.
 * While a row is dragged (`lifting`), the lifted card stands in for it, so
 * its slot empties, and the others shift by `offset` to part around the gap.
 */
function DraggableRow({
  todo,
  listId,
  lifting,
  offset,
  animate,
  ...props
}: Omit<
  TodoRowProps,
  "bodyProps" | "containerProps" | "density" | "rowStyle"
> & {
  listId: string;
  lifting: boolean;
  offset: number;
  animate: boolean;
}) {
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({
    id: todo.id,
    data: { todo },
  });
  // dnd-kit's attributes make the element a "button" with its own
  // description; the row's button already is one, with a better name.
  const { role: _role, tabIndex: _tabIndex, ...rest } = attributes;
  return (
    <TodoRow
      {...props}
      todo={todo}
      density="wide"
      away={isDragging}
      rowStyle={
        lifting
          ? {
              transform: offset ? `translateY(${offset}px)` : undefined,
              transition: animate ? PART_TRANSITION : "none",
            }
          : undefined
      }
      rowRef={setNodeRef}
      // The pointer drags the whole row; the title keeps the data hooks the
      // board's keys and focus use.
      containerProps={listeners}
      bodyProps={{
        ...rest,
        "data-row-id": todo.id,
        "data-row-list": listId,
      }}
    />
  );
}

/**
 * One board column: an Archivo title and subline on the shared baseline, a
 * hairline, the "+ Add" composer, then the rows. The whole column accepts a
 * dropped todo, and its rows part around `lift`'s gap where it would land.
 * While its todo is open (`sheetOpen`) the sheet lies over its right edge:
 * the contents move in clear of it, and everything but the selected row
 * recedes.
 */
export function Column({
  listId,
  title,
  subline,
  rows,
  subtasksOf,
  checked,
  collapsing,
  highlightedId,
  selectedId,
  lift = null,
  animate = true,
  settle = null,
  composer,
  icon,
  banner,
  empty,
  waiting,
  loading,
  position = 0,
  error,
  onRename,
  onHide,
  onCopyId,
  onDelete,
  onMenuClosed,
  onBackgroundClick,
  sheetOpen = false,
  resetKey,
  keySection,
  addSelected = false,
  sweepList,
  ...rowCallbacks
}: RowCallbacks & {
  listId: string;
  title: string;
  subline: string;
  rows: TodoWithUrls[];
  subtasksOf: (id: string) => TodoWithUrls[];
  checked: ReadonlySet<string>;
  collapsing: ReadonlySet<string>;
  highlightedId: string | null;
  selectedId: string | null;
  /** A drag on the board: the rows part around its gap. */
  lift?: LiftDrag | null;
  /** False under reduced motion: rows part without sliding. */
  animate?: boolean;
  /** Where rows sat at a drop, so they ease into the new order. */
  settle?: Settle | null;
  composer: ReactNode;
  /** Your list's column: the list icon at the start of the subline. */
  icon?: ReactNode;
  /** Today's overnight pill, in the header's reserved space. */
  banner?: ReactNode;
  empty: string;
  /**
   * Under an empty Today or This week, when the next time list has todos:
   * "4 waiting in this week →", which goes to that column.
   */
  waiting?: { text: string; onGo: () => void } | null;
  loading: boolean;
  /** Its place on the board, from 0: placeholder rows fade along it. */
  position?: number;
  error: ReactNode;
  /** Your list's column: rename in place. */
  onRename?: (name: string) => void;
  /** Your list's column: Hide column, in the ⋯ menu. */
  onHide?: () => void;
  /** Your list's column: Copy list ID, in the ⋯ menu. */
  onCopyId?: () => void;
  /** Your list's column: Delete list, in the ⋯ menu. */
  onDelete?: () => void;
  /** Its ⋯ menu closed (`ColumnHeader`). */
  onMenuClosed?: (item: boolean) => boolean;
  /** A click on the column's empty space: focus it, select nothing. */
  onBackgroundClick?: () => void;
  /** Its todo is open, in the sheet beside it. */
  sheetOpen?: boolean;
  /** What the rows come from: a row that failed to draw retries when it changes. */
  resetKey?: unknown;
  /**
   * The board's keyboard is on this column (`on`, its head focused, nothing
   * selected) or in it (`in`). Marks it for the outline.
   */
  keySection?: "on" | "in";
  /** The keyboard is on Add, not typing: the row keyboard bar beside it. */
  addSelected?: boolean;
  /** Today or This week: when the sweep moves each row (`TodoRow`'s `sweepList`). */
  sweepList?: SweepList;
}) {
  const {
    setNodeRef,
    isOver: over,
    active,
  } = useDroppable({
    id: columnDropId(listId),
    data: { listId },
  });
  // A list being reordered in the sidebar drops nowhere on the board.
  const isOver = over && !isListDrag(active);
  const headingId = `column-${listId}-title`;
  const listRef = useRef<HTMLUListElement>(null);
  const settled = useRef<Settle | null>(null);
  // Runs as `rows` changes, so it catches the render where the drop's new
  // order lands, then plays once per drop.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!settle || settled.current === settle || !list || !rows.length) return;
    const timing = settleTiming();
    if (
      timing &&
      settleRows(list, listId, settle.from, timing, settle.landing)
    ) {
      settled.current = settle;
    }
  }, [settle, rows, listId]);
  // One tab stop per column: its selected row, else its first.
  const tabStopId = rows.some((r) => r.id === selectedId)
    ? selectedId
    : (rows[0]?.id ?? null);
  // A drag's part in this column: lifted from it, its gap in it, both or
  // neither. Rows count as the drag measures them, collapsing ones aside.
  const from = lift?.listId === listId ? lift.from : null;
  const gap = lift?.gap?.listId === listId ? lift.gap : null;
  const live = rows.filter((r) => !collapsing.has(r.id)).map((r) => r.id);
  const offset = (id: string) =>
    lift
      ? columnPart(from, gap?.index ?? null, live.indexOf(id), lift.height)
      : 0;
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard reaches a column through its rows and title
    <section
      ref={setNodeRef}
      aria-labelledby={headingId}
      data-column={listId}
      data-slide={listId}
      onClick={(e) => {
        if (isColumnBackground(e.target)) onBackgroundClick?.();
      }}
      data-sheet-open={sheetOpen ? "" : undefined}
      data-key-section={keySection}
      className={`n-section-outline relative flex h-full ${COLUMN_WIDTH} flex-col border-l border-n-hairline bg-n-canvas first:border-l-0`}
    >
      <ColumnHeader
        listId={listId}
        title={title}
        subline={subline}
        icon={icon}
        banner={banner}
        onRename={onRename}
        onHide={onHide}
        onCopyId={onCopyId}
        onDelete={onDelete}
        onMenuClosed={onMenuClosed}
        sheetOpen={sheetOpen}
      />
      <div
        aria-hidden="true"
        className={`mr-(--n-sheet-overlap) ml-6 h-px shrink-0 bg-n-hairline transition-opacity duration-(--n-duration-base) ease-n-out ${
          sheetOpen ? RECEDE : ""
        }`}
      />
      <div
        data-column-body={listId}
        className={`min-h-0 flex-1 overflow-y-auto pt-2.5 pb-10 [scrollbar-gutter:stable] [scrollbar-width:thin] ${COLUMN_PADDING}`}
      >
        <div
          data-column-composer
          className={`relative transition-opacity duration-(--n-duration-base) ${
            sheetOpen ? RECEDE : ""
          }`}
        >
          {addSelected && <SelectionBar />}
          {composer}
        </div>
        {loading ? (
          <>
            <p className="sr-only" aria-live="polite">
              {APP_COPY.loading}
            </p>
            <SkeletonRows column={position} />
          </>
        ) : error ? (
          error
        ) : (
          <ViewBoundary view="column" resetKey={resetKey}>
            <div data-drop-area={listId} className="relative min-h-24">
              {gap && lift && (
                // Under the rows, filling the space they part to leave.
                <div
                  aria-hidden="true"
                  data-drop-gap
                  style={{ top: gap.top, height: lift.height }}
                  className={`pointer-events-none absolute -inset-x-2.5 ${
                    animate
                      ? "transition-[top] duration-(--n-duration-fast) ease-n-out"
                      : ""
                  }`}
                >
                  <span className="absolute inset-x-0 inset-y-1 rounded-n-field bg-n-brand-soft" />
                </div>
              )}
              {rows.length === 0 ? (
                <div
                  className={`transition-colors duration-(--n-duration-fast) ${
                    isOver ? "text-n-ink" : "text-n-ink-subtle"
                  } ${gap ? "invisible" : ""}`}
                >
                  <EmptyLine text={empty} density="wide" />
                  {waiting && (
                    <button
                      type="button"
                      onClick={waiting.onGo}
                      className="-mt-1 ml-[29px] flex min-h-8 w-fit cursor-pointer items-center gap-1 rounded-n-chip px-0.5 text-n-wide-body text-n-ink-muted n-focus"
                    >
                      {waiting.text}
                      <ArrowRight size={15} aria-hidden="true" />
                    </button>
                  )}
                </div>
              ) : (
                <ul
                  ref={listRef}
                  data-row-list={listId}
                  className={`m-0 list-none p-0 ${sheetOpen ? SHEET_ROWS : ""}`}
                >
                  {rows.map((todo) => (
                    <DraggableRow
                      key={todo.id}
                      todo={todo}
                      listId={listId}
                      subtasks={subtasksOf(todo.id)}
                      checked={checked.has(todo.id)}
                      collapsing={collapsing.has(todo.id)}
                      highlighted={highlightedId === todo.id}
                      selected={selectedId === todo.id}
                      tabStop={tabStopId === todo.id}
                      lifting={!!lift}
                      offset={collapsing.has(todo.id) ? 0 : offset(todo.id)}
                      animate={animate}
                      sweepList={sweepList}
                      {...rowCallbacks}
                    />
                  ))}
                </ul>
              )}
            </div>
          </ViewBoundary>
        )}
      </div>
    </section>
  );
}
