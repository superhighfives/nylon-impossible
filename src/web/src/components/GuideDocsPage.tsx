import { parseTodoDate } from "@nylon-impossible/shared/todo-date";
import { Link } from "@tanstack/react-router";
import {
  CalendarDays,
  CircleCheck,
  Clock,
  Link2,
  List,
  type LucideIcon,
  Plus,
} from "lucide-react";
import { Fragment, type ReactNode } from "react";
import {
  DocsLayout,
  type DocsNavSection,
  DocsSection,
  DocsSubheading,
  DocsTable,
  slugify,
} from "./DocsLayout";
import { Keys } from "./ui/Keys";
import { GROUPS, visibleCommands } from "./wide/commands";

const LINK = "rounded-sm text-n-ink underline hover:no-underline n-focus";
const LIST = "list-disc space-y-2 pl-5 marker:text-n-ink-subtle";
const KEYCAP =
  "inline-flex h-6 min-w-6 items-center justify-center rounded-n-chip border border-n-hairline bg-n-surface px-1.5 align-middle font-n-text text-n-wide-meta font-medium text-n-ink";
/** Yellow as a fill with dark ink, never as text (Settled, Brand accent). */
const MARK = "rounded-n-chip bg-n-brand-soft px-1 text-n-ink";
const REPO = "https://github.com/superhighfives/nylon-impossible";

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

const TECH_STACK: { name: string; detail: string }[] = [
  { name: "Runtime", detail: "Cloudflare Workers" },
  { name: "Sync", detail: "Durable Objects, over WebSockets" },
  { name: "Database", detail: "Cloudflare D1, with Drizzle" },
  { name: "API", detail: "Hono" },
  { name: "Web", detail: "React and TanStack Start" },
  { name: "iPhone and Mac", detail: "SwiftUI" },
  { name: "Accounts", detail: "Clerk" },
];

const BASICS: { icon: LucideIcon; title: string; text: ReactNode }[] = [
  {
    icon: Clock,
    title: "Today, this week, someday",
    text: "A todo gets a full day in today, then moves to this week at midnight. After seven days there it settles in someday.",
  },
  {
    icon: Plus,
    title: "Adding a todo",
    text: (
      <>
        Type it and press <Kbd>↵</Kbd>. It lands in the list you’re looking at.
        End it with a day, like “Pay rent fri”, and it’s due then.
      </>
    ),
  },
  {
    icon: CircleCheck,
    title: "Done means gone",
    text: (
      <>
        A todo you mark done leaves straight away. Changed your mind? Undo is in
        the toast, or press <Kbd>Z</Kbd>.
      </>
    ),
  },
  {
    icon: List,
    title: "Lists",
    text: "For things that don’t belong to a time, like groceries or books to read. A todo lives in one list at a time, and lists never age.",
  },
  {
    icon: CalendarDays,
    title: "Due and repeat",
    text: "Due is a day, separate from the list a todo sits in. A repeating todo comes back with its next due day when you mark it done.",
  },
  {
    icon: Link2,
    title: "Links",
    text: "Paste a link and Nylon fetches what’s behind it. A todo that’s only a link is renamed after the page it points to.",
  },
];

const SECTIONS: DocsNavSection[] = [
  {
    id: "basics",
    label: "Basics",
    items: BASICS.map((b) => ({
      id: `basics-${slugify(b.title)}`,
      label: b.title,
    })),
  },
  { id: "time-lists", label: "Today, this week, someday" },
  { id: "typed-dates", label: "Typed dates" },
  { id: "done-and-lists", label: "Done and lists" },
  { id: "due-and-repeat", label: "Due and repeat" },
  { id: "subtasks-and-notes", label: "Subtasks and notes" },
  {
    id: "keyboard-shortcuts",
    label: "Keyboard shortcuts",
    items: GROUPS.map((g) => ({ id: `shortcuts-${slugify(g)}`, label: g })),
  },
  { id: "siri-and-sharing", label: "Siri and sharing" },
  { id: "widgets-and-menu-bar", label: "Widgets and the menu bar" },
  { id: "settings", label: "Settings" },
  { id: "tech-stack", label: "Tech stack" },
  { id: "open-source", label: "Open source" },
];

function Kbd({ children }: { children: string }) {
  return (
    <kbd className={KEYCAP}>
      <Keys keys={children} />
    </kbd>
  );
}

/** The typed words with the ones Nylon reads as a date marked, as the composer would. */
function TypedDate({ typed }: { typed: string }) {
  const match = parseTodoDate(typed).matched;
  if (!match) return <>{typed}</>;
  return (
    <>
      {typed.slice(0, match.start)}
      <mark className={MARK}>{match.text}</mark>
      {typed.slice(match.end)}
    </>
  );
}

/** Siri's `{todo}` and `{list}` slots, set apart from the words you say. */
function Phrase({ text }: { text: string }) {
  return (
    <>
      “
      {text.split(/(\{[^}]+\})/).map((part) =>
        part.startsWith("{") ? (
          <mark key={part} className={MARK}>
            {part.slice(1, -1)}
          </mark>
        ) : (
          <Fragment key={part}>{part}</Fragment>
        ),
      )}
      ”
    </>
  );
}

function External({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={LINK}>
      {children}
    </a>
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
    <DocsLayout
      title="Guide"
      sections={SECTIONS}
      lede={
        <p>
          Everything you need to know about using Nylon, on the web, iPhone and
          the Mac’s menu bar. Writing a script? The{" "}
          <Link to="/docs/api" className={LINK}>
            API
          </Link>{" "}
          has its own page.
        </p>
      }
    >
      <DocsSection id="basics" title="Basics">
        <p>
          Nylon is a todo app built around time. Today, this week and someday
          are a flow that todos move through on their own, and your lists sit
          beside them as permanent collections.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {BASICS.map(({ icon: Icon, title, text }) => (
            <div
              key={title}
              id={`basics-${slugify(title)}`}
              data-docs-target
              className="scroll-mt-8 rounded-n-field bg-n-surface p-4 ring-1 ring-n-hairline ring-inset"
            >
              <h3 className="flex items-center gap-2.5 font-n-display text-n-landing-card-title">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-n-chip bg-n-brand text-n-brand-ink">
                  <Icon size={15} strokeWidth={2.25} aria-hidden="true" />
                </span>
                {title}
              </h3>
              <p className="mt-2 text-n-wide-body text-n-ink-muted">{text}</p>
            </div>
          ))}
        </div>
      </DocsSection>

      <DocsSection id="time-lists" title="Today, this week, someday">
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
      </DocsSection>

      <DocsSection id="typed-dates" title="Typed dates">
        <p>
          End a todo with a day and Nylon makes it due then, taking the words
          out of the title. This works everywhere you add a todo, Siri and the
          share sheet included.
        </p>
        <DocsTable
          head={["You type", "You get"]}
          rows={TYPED_DATE_EXAMPLES.map(({ typed, result }) => ({
            key: typed,
            cells: [<TypedDate key="t" typed={typed} />, result],
          }))}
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
      </DocsSection>

      <DocsSection id="done-and-lists" title="Done and lists">
        <p>
          A todo you mark done leaves its list straight away, with Undo in the
          toast. Everything you’ve finished is on the Done page, grouped by day.
          Tick one there to put it back in the list it was finished from.
        </p>
        <ul className={LIST}>
          <li>
            Moving a todo into one of your lists takes it out of today, this
            week or someday. Pin a todo to keep it at the top of its list.
          </li>
          <li>
            On a wide screen, every list is a column, after someday and before
            Done. Hide or show a list from the sidebar, and drag todos between
            columns.
          </li>
          <li>
            Deleting a list happens straight away, with Undo in the toast.
          </li>
        </ul>
      </DocsSection>

      <DocsSection id="due-and-repeat" title="Due and repeat">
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
      </DocsSection>

      <DocsSection id="subtasks-and-notes" title="Subtasks and notes">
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
      </DocsSection>

      <DocsSection id="keyboard-shortcuts" title="Keyboard shortcuts">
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
            <div key={group}>
              <DocsSubheading id={`shortcuts-${slugify(group)}`}>
                {group}
              </DocsSubheading>
              <DocsTable
                rows={rows.map((c) => ({
                  key: c.id,
                  cells: [
                    c.label,
                    <span
                      key="k"
                      className="inline-flex flex-wrap justify-end gap-1.5 text-n-wide-meta"
                    >
                      {c.keys.map((combo, i) => (
                        <span key={combo.join("+")} className="flex gap-1">
                          {i > 0 && <span className="self-center">or</span>}
                          {combo.map((k) => (
                            <Kbd key={k}>{k}</Kbd>
                          ))}
                        </span>
                      ))}
                    </span>,
                  ],
                }))}
              />
            </div>
          );
        })}
      </DocsSection>

      <DocsSection id="siri-and-sharing" title="Siri and sharing">
        <p>
          On iPhone and Mac, ask Siri to add a todo. Typed dates work here too:
          “Add pay rent tomorrow to Nylon”.
        </p>
        <DocsTable
          head={["Say", "What happens"]}
          rows={SIRI_PHRASES.map(({ phrase, result }) => ({
            key: phrase,
            cells: [<Phrase key="p" text={phrase} />, result],
          }))}
        />
        <p>
          Share a page from Safari, or anything with a link from another app,
          and Nylon turns it into a todo named after what’s there. Pick the list
          before you save.
        </p>
      </DocsSection>

      <DocsSection id="widgets-and-menu-bar" title="Widgets and the menu bar">
        <ul className={LIST}>
          <li>
            Nylon’s widget shows today’s todos and anything due or overdue. Tap
            + for a new todo.
          </li>
          <li>
            A control for Control Center and the Lock Screen opens a new todo.
          </li>
          <li>
            On the Mac, Nylon lives in the menu bar: quick add over today’s
            todos. Press <Kbd>⌃⌥Space</Kbd> from any app to open it. Change the
            shortcut, or turn it off, in Settings.
          </li>
        </ul>
      </DocsSection>

      <DocsSection id="settings" title="Settings">
        <DocsTable
          rows={[
            {
              key: "appearance",
              cells: ["Appearance", "System, light or dark"],
            },
            {
              key: "timezone",
              cells: [
                "Timezone",
                "Whose midnight the night’s moves use. Automatic follows your device",
              ],
            },
            {
              key: "token",
              cells: [
                "API token",
                <>
                  A read-only token for your scripts.{" "}
                  <Link to="/docs/api" className={LINK}>
                    API
                  </Link>
                </>,
              ],
            },
          ]}
        />
        <p>
          Settings sync across your devices, except the Mac’s shortcut, which is
          per Mac.
        </p>
      </DocsSection>

      <DocsSection id="tech-stack" title="Tech stack">
        <p>Nylon runs at the edge, with native apps on Apple’s platforms.</p>
        <DocsTable
          rows={TECH_STACK.map(({ name, detail }) => ({
            key: name,
            cells: [name, detail],
          }))}
        />
      </DocsSection>

      <DocsSection id="open-source" title="Open source">
        <p>
          Nylon is open source, built in the open on GitHub. Bug reports and
          ideas are welcome.
        </p>
        <DocsTable
          rows={[
            {
              key: "source",
              cells: [
                "View the source",
                <External key="a" href={REPO}>
                  github.com/…/nylon-impossible ↗
                </External>,
              ],
            },
            {
              key: "issues",
              cells: [
                "Report a bug or an idea",
                <External key="a" href={`${REPO}/issues/new`}>
                  github.com/…/issues ↗
                </External>,
              ],
            },
            {
              key: "sponsor",
              cells: [
                "Sponsor the work",
                <External
                  key="a"
                  href="https://github.com/sponsors/superhighfives"
                >
                  github.com/sponsors/… ↗
                </External>,
              ],
            },
            {
              key: "support",
              cells: [
                "Get help",
                <Link key="a" to="/support" className={LINK}>
                  Support
                </Link>,
              ],
            },
          ]}
        />
      </DocsSection>
    </DocsLayout>
  );
}
