import { Link } from "@tanstack/react-router";
import { type ReactNode, useEffect, useState } from "react";

export interface DocsNavItem {
  id: string;
  label: string;
}

/** A section in the side nav; `items` are its subsections, linked beneath it. */
export interface DocsNavSection extends DocsNavItem {
  items?: DocsNavItem[];
}

const LINK =
  "rounded-sm transition-colors duration-(--n-duration-fast) active:text-n-ink pointer-fine:hover:text-n-ink n-focus";

/** Turns a label into an anchor id: "Move around" → "move-around". */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * The id of the `[data-docs-target]` being read: of those crossing a band
 * near the top of the window, the one that starts lowest, so a subsection
 * wins over the section around it. At the bottom of the page the last one
 * wins, since short sections there never reach the band.
 */
function useActiveSection(initial: string): string {
  const [active, setActive] = useState(initial);
  useEffect(() => {
    // Without it (jsdom, very old browsers) the nav still links; it just
    // doesn't follow the scroll.
    if (typeof IntersectionObserver === "undefined") return;
    const atBottom = () => {
      const { scrollTop, scrollHeight, clientHeight } =
        document.documentElement;
      return scrollTop + clientHeight >= scrollHeight - 2;
    };
    const targets = [
      ...document.querySelectorAll<HTMLElement>("[data-docs-target]"),
    ];
    const visible = new Set<HTMLElement>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          if (entry.isIntersecting) visible.add(el);
          else visible.delete(el);
        }
        if (atBottom()) return;
        let current: HTMLElement | undefined;
        for (const el of visible) {
          if (
            !current ||
            el.getBoundingClientRect().top > current.getBoundingClientRect().top
          ) {
            current = el;
          }
        }
        if (current) setActive(current.id);
      },
      { rootMargin: "-15% 0px -75% 0px" },
    );
    for (const el of targets) observer.observe(el);
    const onScroll = () => {
      const last = targets.at(-1);
      if (last && atBottom()) setActive(last.id);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", onScroll);
    };
  }, []);
  return active;
}

function navLinkClass(isActive: boolean, strong: boolean): string {
  return `-ml-px block border-l-2 py-1 pl-3 transition-colors duration-(--n-duration-fast) n-focus ${
    strong ? "font-medium" : ""
  } ${
    isActive
      ? "border-n-ink text-n-ink"
      : "border-transparent text-n-ink-muted pointer-fine:hover:text-n-ink"
  }`;
}

/**
 * The docs pages' frame, /docs and /docs/api: the wordmark and the two
 * pages up top, a sticky nav of the page's sections beside it on wide
 * screens (chips above it on narrow ones), and the landing page's footer.
 */
export function DocsLayout({
  title,
  lede,
  meta,
  sections,
  children,
}: {
  title: string;
  lede: ReactNode;
  /** A quiet line under the title, like the API's "Last updated". */
  meta?: string;
  sections: DocsNavSection[];
  children: ReactNode;
}) {
  const active = useActiveSection(sections[0]?.id ?? "");
  return (
    <div className="min-h-screen bg-n-canvas text-n-ink">
      <div className="mx-auto max-w-5xl px-6 sm:px-8">
        <header className="flex h-16 items-center justify-between border-b border-n-hairline">
          <Link
            to="/"
            className="rounded-sm font-n-display text-n-landing-wordmark n-focus"
          >
            Nylon
          </Link>
          <nav
            aria-label="Docs"
            className="flex gap-5 text-n-landing-caption text-n-ink-muted"
          >
            <Link
              to="/docs"
              activeOptions={{ exact: true }}
              activeProps={{ className: "text-n-ink", "aria-current": "page" }}
              className={LINK}
            >
              Guide
            </Link>
            <Link
              to="/docs/api"
              activeProps={{ className: "text-n-ink", "aria-current": "page" }}
              className={LINK}
            >
              API
            </Link>
          </nav>
        </header>

        <div className="pt-12 pb-16 sm:pt-16 lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-14">
          <aside className="hidden lg:block">
            <nav
              aria-label="On this page"
              className="sticky top-8 max-h-[calc(100vh-4rem)] overflow-y-auto text-n-wide-secondary"
            >
              <ul className="space-y-3 border-l border-n-hairline">
                {sections.map((section) => (
                  <li key={section.id}>
                    <a
                      href={`#${section.id}`}
                      className={navLinkClass(active === section.id, true)}
                    >
                      {section.label}
                    </a>
                    {section.items && section.items.length > 0 && (
                      <ul className="mt-1">
                        {section.items.map((item) => (
                          <li key={item.id}>
                            <a
                              href={`#${item.id}`}
                              className={`${navLinkClass(active === item.id, false)} pl-6`}
                            >
                              {item.label}
                            </a>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            </nav>
          </aside>

          <main className="min-w-0 max-w-2xl">
            <h1 className="font-n-display text-n-landing-hero">{title}</h1>
            {meta && (
              <p className="mt-2 text-n-landing-caption text-n-ink-muted">
                {meta}
              </p>
            )}
            <div className="mt-4 text-n-landing-lede text-n-ink-muted text-pretty">
              {lede}
            </div>

            <nav
              aria-label="Sections"
              className="mt-8 flex flex-wrap gap-2 lg:hidden"
            >
              {sections.map((section) => (
                <a
                  key={section.id}
                  href={`#${section.id}`}
                  className="rounded-full bg-n-fill px-3 py-1 text-n-landing-caption text-n-ink-muted transition-colors duration-(--n-duration-fast) n-focus pointer-fine:hover:text-n-ink"
                >
                  {section.label}
                </a>
              ))}
            </nav>

            <div className="mt-14 space-y-16">{children}</div>
          </main>
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-n-hairline py-8 text-n-landing-caption text-n-ink-muted">
          <span className="font-n-display font-bold text-n-ink">Nylon</span>
          <nav aria-label="Footer" className="flex gap-5">
            <Link to="/" className={LINK}>
              Home
            </Link>
            <Link to="/privacy" className={LINK}>
              Privacy
            </Link>
            <Link to="/terms" className={LINK}>
              Terms
            </Link>
            <Link to="/support" className={LINK}>
              Support
            </Link>
          </nav>
        </footer>
      </div>
    </div>
  );
}

/** A top-level docs section: an anchor the side nav links to and tracks. */
export function DocsSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      data-docs-target
      className="scroll-mt-8 space-y-4 text-n-landing-body"
    >
      <h2 className="font-n-display text-n-landing-section">{title}</h2>
      {children}
    </section>
  );
}

/** A subsection heading the side nav lists under its section. */
export function DocsSubheading({
  id,
  children,
}: {
  id: string;
  children: string;
}) {
  return (
    <h3
      id={id}
      data-docs-target
      className="scroll-mt-8 pt-2 text-n-wide-label text-n-ink-muted"
    >
      {children}
    </h3>
  );
}

/**
 * Two-column rows with hairlines between them, like the old help page. The
 * second column sits right, for short values; `wide` puts it left, for prose.
 */
export function DocsTable({
  head,
  rows,
  wide = false,
}: {
  head?: [string, string];
  wide?: boolean;
  rows: { key: string; cells: [ReactNode, ReactNode] }[];
}) {
  return (
    <table className="w-full border-collapse text-left text-n-wide-body">
      {head && (
        <thead>
          <tr className="text-n-wide-label text-n-ink-muted">
            <th className="pb-2 pr-4 font-semibold">{head[0]}</th>
            <th className={`pb-2 font-semibold ${wide ? "" : "text-right"}`}>
              {head[1]}
            </th>
          </tr>
        </thead>
      )}
      <tbody>
        {rows.map(({ key, cells: [a, b] }) => (
          <tr key={key} className="border-t border-n-hairline align-top">
            <td className="py-2.5 pr-4">{a}</td>
            <td
              className={`py-2.5 text-n-ink-muted ${wide ? "" : "text-right"}`}
            >
              {b}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
