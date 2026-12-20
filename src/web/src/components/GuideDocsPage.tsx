import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { LegalPage, LegalSection } from "./LegalPage";
import { Keys } from "./ui/Keys";
import { GROUPS, visibleCommands } from "./wide/commands";

const LINK = "rounded-sm text-n-ink underline hover:no-underline n-focus";
const LIST = "list-disc space-y-1 pl-5";
const KEYCAP =
  "inline-flex h-6 min-w-6 items-center justify-center rounded-n-chip border border-n-hairline bg-n-surface px-1.5 font-n-text text-n-wide-meta font-medium text-n-ink";

/**
 * Typed dates and what they set, as the guide shows them. The test runs each
 * one through `parseTodoDate`, so an example can't drift from the parser.
 */
export const TYPED_DATE_EXAMPLES: { typed: string; result: string }[] = [
  { typed: "Pay rent tomorrow", result: "Due tomorrow" },
  { typed: "Water the plants tonight", result: "Due today" },
  { typed: "Send invoice fri", result: "Due Friday" },
  { typed: "Send invoice by friday", result: "Due Friday" },
  { typed: "Book flights next week", result: "Due next Monday" },
  { typed: "Renew passport oct 30", result: "Due October 30" },
  { typed: "Call Mum about Sunday lunch", result: "No due day" },
];

/** Siri's phrases, from the app's AppShortcuts.swift. */
const SIRI_PHRASES: { phrase: string; result: string }[] = [
  { phrase: "Add {todo} to Nylon", result: "Adds it to today" },
  { phrase: "Nylon add {todo}", result: "Adds it to today" },
  { phrase: "Add a todo to Nylon", result: "Asks what to add" },
  { phrase: "Add to {list} in Nylon", result: "Asks what to add to that list" },
  { phrase: "New todo in Nylon", result: "Asks what to add" },
];

function Kbd({ children }: { children: string }) {
  return (
    <kbd className={KEYCAP}>
      <Keys keys={children} />
    </kbd>
  );
}

function Table({
  head,
  rows,
}: {
  head: [string, string];
  rows: [ReactNode, ReactNode][];
}) {
  return (
    <table className="w-full border-collapse text-left">
      <thead>
        <tr className="border-b border-n-hairline text-n-ink-muted">
          <th className="py-2 pr-4 font-medium">{head[0]}</th>
          <th className="py-2 font-medium">{head[1]}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([a, b], i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: static rows, never reordered
          <tr key={i} className="border-b border-n-hairline align-top">
            <td className="py-2 pr-4">{a}</td>
            <td className="py-2">{b}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * How Nylon works, at /docs. The shortcuts come from the wide board's
 * command registry, the same list the ? dialog reads, so a new key shows
 * up here too. Words follow PRINCIPLES.md's Vocabulary and Copy rules.
 */
export function GuideDocsPage() {
  const commands = visibleCommands(false);
  return (
    <LegalPage title="Guide">
      <p>
        Nylon is a todo app built around time. Today, this week and someday are
        a flow that todos move through on their own, and your lists sit beside
        them as permanent collections. It runs on the web, iPhone and the Mac’s
        menu bar, synced to one account. Writing a script? The{" "}
        <Link to="/docs/api" className={LINK}>
          API
        </Link>{" "}
        has its own page.
      </p>

      <LegalSection heading="Today, this week, someday">
        <p>
          Every todo sits in exactly one list. The three time lists are where
          new things go, and they age on their own each night:
        </p>
        <ul className={LIST}>
          <li>
            A todo gets at least a full day in today. At the first midnight
            after that, it moves to this week.
          </li>
          <li>After seven days in this week, it settles in someday.</li>
          <li>Someday and your own lists never age.</li>
        </ul>
        <p>
          Todos only ever move backward on their own. Nothing is pulled forward
          because its due day is close: move it back yourself when you want it.
          A todo that’s about to move says so on its row, like “Moves tonight”,
          and the next morning today notes what moved overnight.
        </p>
        <p>Midnight is yours: the one in the timezone set in Settings.</p>
      </LegalSection>

      <LegalSection heading="Adding todos">
        <p>
          Type it and press <Kbd>↵</Kbd>. It lands in the list you’re looking
          at. On a wide screen, <Kbd>N</Kbd> starts typing in the column the
          keyboard is on, and <Kbd>⌘N</Kbd> opens quick add from anywhere.
        </p>
        <p>
          Paste a link and Nylon fetches what’s behind it. A todo that’s only a
          link is renamed after the page it points to.
        </p>
      </LegalSection>

      <LegalSection heading="Typed dates">
        <p>
          End a todo with a day and Nylon makes it due then, taking the words
          out of the title. This works everywhere you add a todo, Siri and the
          share sheet included.
        </p>
        <Table
          head={["You type", "You get"]}
          rows={TYPED_DATE_EXAMPLES.map(({ typed, result }) => [typed, result])}
        />
        <ul className={LIST}>
          <li>
            “today”, “tonight”, “tomorrow” and “tmrw” count anywhere in the
            todo. Weekdays, “next week” and dates only count at the end, so
            “Call Mum about Sunday lunch” stays as typed.
          </li>
          <li>
            A weekday can be short or long (“fri”, “friday”), and “by”, “on” or
            “due” in front of it is fine.
          </li>
          <li>
            A weekday that’s today means next week, and a date that’s passed
            means next year.
          </li>
        </ul>
      </LegalSection>

      <LegalSection heading="Done">
        <p>
          A todo you mark done leaves its list straight away. Changed your mind?
          Undo is in the toast, or press <Kbd>Z</Kbd>.
        </p>
        <p>
          Everything you’ve finished is on the Done page, grouped by day. Tick
          one there to put it back in the list it was finished from.
        </p>
      </LegalSection>

      <LegalSection heading="Lists">
        <ul className={LIST}>
          <li>
            Your lists are for things that don’t belong to a time, like
            groceries or books to read. Moving a todo into one takes it out of
            today, this week or someday.
          </li>
          <li>Pin a todo to keep it at the top of its list.</li>
          <li>
            On a wide screen, every list is a column, after someday and before
            Done. Hide or show a list from the sidebar, and drag todos between
            columns.
          </li>
          <li>
            Deleting a list happens straight away, with Undo in the toast.
          </li>
        </ul>
      </LegalSection>

      <LegalSection heading="Due and repeat">
        <p>
          Due is a day, separate from the list a todo sits in. A todo due Friday
          can live in someday, and an overdue one shows its day in red.
        </p>
        <p>
          A todo can repeat daily, weekly, monthly or yearly. Marking it done
          moves its due day to the next one instead of finishing it, and puts it
          where that day belongs: today if it’s due today or tomorrow, this week
          within seven days, otherwise someday.
        </p>
        <ul className={LIST}>
          <li>
            Missed days don’t pile up: a daily todo left for a week comes back
            due tomorrow, not seven times.
          </li>
          <li>
            A monthly repeat keeps its day. One on the 31st is due the 28th in
            February, then the 31st again in March.
          </li>
        </ul>
      </LegalSection>

      <LegalSection heading="Subtasks and notes">
        <p>
          Open a todo to give it subtasks and notes. Every edit saves as you
          make it.
        </p>
        <ul className={LIST}>
          <li>
            Marking a todo done marks its subtasks done too, and putting it back
            reopens them.
          </li>
          <li>
            A todo with subtasks can’t repeat, and a subtask can’t have its own.
          </li>
          <li>
            Notes take Markdown. <Kbd>⌘B</Kbd>, <Kbd>⌘I</Kbd> and <Kbd>⌘E</Kbd>{" "}
            make the selection bold, italic or code.
          </li>
        </ul>
      </LegalSection>

      <LegalSection heading="Keyboard shortcuts">
        <p>
          On a wide screen, everything you can click you can also do from the
          keyboard. Shortcuts work when you’re not typing in a field. Press{" "}
          <Kbd>?</Kbd> in Nylon to see them, or <Kbd>⌘K</Kbd> to search todos
          and commands. On Windows and Linux, Ctrl stands in for ⌘ and Alt for
          ⌥.
        </p>
        {GROUPS.map((group) => {
          const rows = commands.filter((c) => c.group === group);
          if (rows.length === 0) return null;
          return (
            <div key={group} className="pt-2">
              <h3 className="text-n-wide-label text-n-ink-muted">{group}</h3>
              <dl className="mt-1 grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1.5">
                {rows.map((c) => (
                  <div key={c.id} className="contents">
                    <dt>{c.label}</dt>
                    <dd className="m-0 flex flex-wrap justify-end gap-1.5 text-n-wide-meta text-n-ink-muted">
                      {c.keys.map((combo, i) => (
                        <span key={combo.join("+")} className="flex gap-1">
                          {i > 0 && <span className="self-center">or</span>}
                          {combo.map((k) => (
                            <Kbd key={k}>{k}</Kbd>
                          ))}
                        </span>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          );
        })}
      </LegalSection>

      <LegalSection heading="iPhone and Mac">
        <p>Ask Siri to add a todo. Typed dates work here too.</p>
        <Table
          head={["Say", "What happens"]}
          rows={SIRI_PHRASES.map(({ phrase, result }) => [phrase, result])}
        />
        <ul className={LIST}>
          <li>
            Share a page from Safari, or anything with a link from another app,
            and Nylon turns it into a todo named after what’s there. Pick the
            list before you save.
          </li>
          <li>
            Nylon’s widget shows today’s todos and anything due or overdue. Tap
            + for a new todo. A control for Control Center and the Lock Screen
            opens a new todo too.
          </li>
          <li>
            On the Mac, Nylon lives in the menu bar: quick add over today’s
            todos. Press <Kbd>⌃⌥Space</Kbd> from any app to open it. Change the
            shortcut, or turn it off, in Settings.
          </li>
        </ul>
      </LegalSection>

      <LegalSection heading="Settings">
        <ul className={LIST}>
          <li>Appearance: system, light or dark.</li>
          <li>
            Timezone: whose midnight the night’s moves use. Automatic follows
            your device; pick one to keep it fixed.
          </li>
          <li>
            API token: a read-only token for your own scripts. See the{" "}
            <Link to="/docs/api" className={LINK}>
              API
            </Link>
            .
          </li>
        </ul>
        <p>
          Settings sync across your devices, except the Mac’s shortcut, which is
          per Mac.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
