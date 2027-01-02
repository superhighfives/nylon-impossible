import { APP_COPY } from "@nylon-impossible/shared";
import { Check } from "lucide-react";
import { EmptyLine } from "@/components/phone/EmptyLine";
import { displayTitle, groupDoneByDay } from "@/components/phone/model";
import { SelectionBar } from "@/components/phone/TodoRow";
import { ROW_HOVER } from "@/components/ui/styles";
import { ViewBoundary } from "@/components/ViewBoundary";
import type { TodoWithUrls } from "@/types/database";
import {
  COLUMN_WIDTH,
  ColumnHeader,
  isColumnBackground,
  TINTED,
} from "./Column";

/** Done's column id: always the board's last column, not a list. */
export const DONE_COLUMN = "done";

/**
 * Done as the board's last column: finished todos grouped by day. Rows
 * select like any column's; the check, Enter, Space or X puts one back, and
 * Delete removes it (both handled by the board's keys, bar Enter and Space,
 * which press the row). A hairline closes its right edge, where the board's
 * end begins.
 */
export function DoneColumn({
  todos,
  listName,
  listInSentence,
  now,
  timeZone,
  selectedId,
  onSelect,
  onRestore,
  onBackgroundClick,
  loading = false,
  keySection,
}: {
  todos: TodoWithUrls[];
  listName: (id: string) => string;
  /** The list inside a sentence: "Put “Milk” back in today". */
  listInSentence: (id: string) => string;
  now: Date;
  timeZone: string;
  selectedId: string | null;
  onSelect: (todo: TodoWithUrls) => void;
  onRestore: (todo: TodoWithUrls) => void;
  /** A click on the column's empty space: focus it, select nothing. */
  onBackgroundClick?: () => void;
  /**
   * Todos haven't arrived: nothing, not "Nothing done yet." Done is never
   * among the first three columns, so the skeleton's fade has ended by it.
   */
  loading?: boolean;
  /** The board's keyboard is on Done or in it: marks it for the outline. */
  keySection?: "on" | "in";
}) {
  const groups = groupDoneByDay(todos, now, timeZone);
  // One tab stop: the selected row, else the first.
  const all = groups.flatMap((g) => g.items);
  const tabStopId = all.some((t) => t.id === selectedId)
    ? selectedId
    : (all[0]?.id ?? null);
  const headingId = `column-${DONE_COLUMN}-title`;
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the keyboard reaches a column through its rows and title
    <section
      aria-labelledby={headingId}
      data-column={DONE_COLUMN}
      data-slide={DONE_COLUMN}
      data-key-section={keySection}
      onClick={(e) => {
        if (isColumnBackground(e.target)) onBackgroundClick?.();
      }}
      className={`n-section-outline relative flex h-full ${COLUMN_WIDTH} flex-col border-x border-n-hairline ${TINTED}`}
    >
      <ColumnHeader
        listId={DONE_COLUMN}
        title="Done"
        subline="Finished todos, by day"
        muted
      />
      <div aria-hidden="true" className="mx-6 h-px shrink-0 bg-n-hairline" />
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-2.5 pb-10 [scrollbar-gutter:stable] [scrollbar-width:thin]">
        {loading ? (
          <p className="sr-only" aria-live="polite">
            {APP_COPY.loading}
          </p>
        ) : groups.length === 0 ? (
          <div className="text-n-ink-subtle">
            {/* The composer's height: Done has no "+ Add", so its line sits
                level with the first row in the columns beside it. */}
            <div aria-hidden="true" className="h-10" />
            <EmptyLine text="Nothing done yet." density="wide" />
          </div>
        ) : (
          // Level with the first row beside it, as the empty line is.
          <ViewBoundary view="done" resetKey={todos} className="mt-10">
            {groups.map((group) => (
              <section key={group.label} className="pt-2 pb-1">
                <h3 className="m-0 mb-1 text-n-wide-label text-n-ink-muted">
                  {group.label}
                </h3>
                <ul className="m-0 list-none p-0">
                  {group.items.map((todo) => (
                    <DoneRow
                      key={todo.id}
                      todo={todo}
                      where={listName(todo.listId)}
                      whereInSentence={listInSentence(todo.listId)}
                      selected={selectedId === todo.id}
                      tabStop={tabStopId === todo.id}
                      onSelect={onSelect}
                      onRestore={onRestore}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </ViewBoundary>
        )}
      </div>
    </section>
  );
}

function DoneRow({
  todo,
  where,
  whereInSentence,
  selected,
  tabStop,
  onSelect,
  onRestore,
}: {
  todo: TodoWithUrls;
  where: string;
  whereInSentence: string;
  selected: boolean;
  tabStop: boolean;
  onSelect: (todo: TodoWithUrls) => void;
  onRestore: (todo: TodoWithUrls) => void;
}) {
  const title = displayTitle(todo);
  return (
    <li className="relative">
      {selected && <SelectionBar />}
      <div
        data-row-container
        data-selected={selected ? "" : undefined}
        className={`-mx-2.5 flex items-start gap-3 rounded-n-chip px-2.5 transition-colors duration-(--n-duration-fast) ${
          selected ? "bg-n-fill" : ROW_HOVER
        }`}
      >
        <button
          type="button"
          tabIndex={-1}
          aria-label={`Put “${title}” back in ${whereInSentence}`}
          onClick={() => onRestore(todo)}
          className="-my-0.5 -mr-1.5 -ml-2.5 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-n-field n-focus-inset"
        >
          <span className="flex size-[1.375rem] items-center justify-center rounded-[6px] bg-n-fill text-n-ink-muted">
            <Check size={14} strokeWidth={3} aria-hidden="true" />
          </span>
        </button>
        <button
          type="button"
          data-row-id={todo.id}
          data-row-list={DONE_COLUMN}
          tabIndex={tabStop ? 0 : -1}
          aria-description={`Done, from ${whereInSentence}. Enter puts it back.`}
          onFocus={() => onSelect(todo)}
          // A pointer only selects; Enter and Space (a click with no
          // detail) put the todo back.
          onClick={(e) => {
            if (e.detail === 0) onRestore(todo);
            else onSelect(todo);
          }}
          className="-ml-1.5 min-w-0 flex-1 cursor-pointer py-2.5 pr-2 pl-1.5 text-left outline-none"
        >
          <span className="line-clamp-3 block text-n-wide-row-title font-normal text-n-ink-muted line-through wrap-anywhere">
            {title}
          </span>
          <span className="mt-0.5 block text-n-wide-meta text-n-ink-muted">
            {where}
          </span>
        </button>
      </div>
    </li>
  );
}
