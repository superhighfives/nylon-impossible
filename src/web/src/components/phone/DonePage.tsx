import { APP_COPY } from "@nylon-impossible/shared";
import { Check } from "lucide-react";
import { useNow } from "@/hooks/useNow";
import type { TodoWithUrls } from "@/types/database";
import { EmptyLine } from "./EmptyLine";
import { Masthead } from "./Masthead";
import { displayTitle, groupDoneByDay, mastheadSubline } from "./model";

/**
 * Done: the switcher's last page, finished todos grouped by day. Tapping a
 * check puts the todo back in the list it was finished from.
 */
export function DonePage({
  todos,
  listName,
  listInSentence,
  timeZone,
  onRestore,
  loading = false,
}: {
  todos: TodoWithUrls[];
  listName: (id: string) => string;
  /** The list inside a sentence: "Put “Milk” back in today". */
  listInSentence: (id: string) => string;
  timeZone: string;
  onRestore: (todo: TodoWithUrls) => void;
  /** Todos haven't arrived: say so, rather than "Nothing done yet." */
  loading?: boolean;
}) {
  const now = useNow();
  const groups = groupDoneByDay(todos, now, timeZone);
  return (
    <>
      <Masthead
        title="Done"
        subline={mastheadSubline("done", 0, now, timeZone)}
      />
      {loading ? (
        <p
          className="mx-5 mt-7 text-n-phone-secondary text-n-ink-muted"
          aria-live="polite"
        >
          {APP_COPY.loading}
        </p>
      ) : groups.length === 0 ? (
        <div className="px-5 pt-2 text-n-ink-subtle">
          <EmptyLine text="Nothing done yet." density="phone" />
        </div>
      ) : (
        groups.map((group) => (
          <section key={group.label} className="px-5 pt-[1.125rem] pb-1">
            <h2 className="mb-1.5 text-n-phone-label text-n-ink-muted">
              {group.label}
            </h2>
            <ul>
              {group.items.map((todo) => (
                <li key={todo.id} className="flex items-start gap-3 py-1.5">
                  <button
                    type="button"
                    aria-label={`Put “${displayTitle(todo)}” back in ${listInSentence(todo.listId)}`}
                    onClick={() => onRestore(todo)}
                    className="-my-1.5 -mr-1.5 -ml-2.5 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-n-field n-focus-inset"
                  >
                    <span className="flex size-6 items-center justify-center rounded-[7px] bg-n-fill text-n-ink-muted">
                      <Check size={16} strokeWidth={3} aria-hidden="true" />
                    </span>
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="text-n-phone-row-title font-normal text-n-ink-muted line-through wrap-anywhere">
                      {displayTitle(todo)}
                    </div>
                    <div className="mt-[3px] text-n-phone-meta text-n-ink-muted">
                      {listName(todo.listId)}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
      {groups.length > 0 && (
        <p className="mx-5 my-3 text-n-phone-meta text-n-ink-muted">
          Tap a check to put a todo back.
        </p>
      )}
    </>
  );
}
