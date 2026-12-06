import { LANDING_STILLS } from "@nylon-impossible/shared/landing-media";
import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { HintsProvider } from "@/hooks/useHints";
import {
  FEATURES,
  KEYBOARD_COMMANDS,
  LANDING_COPY,
  LandingPage,
  MAC_QUICK_ADD_ALT,
  MAC_TODAY_ALT,
} from "../LandingPage";

vi.mock("@clerk/tanstack-react-start", () => ({
  SignInButton: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...props }: { to: string; children: ReactNode }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

describe("LandingPage", () => {
  it("says coming soon, with one Sign in and no way to sign up or join a waitlist", () => {
    render(<LandingPage />);
    expect(screen.getByText(LANDING_COPY.eyebrow)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Sign in" }).length).toBe(1);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Create account" }),
    ).not.toBeInTheDocument();
  });

  it("leads with the headline and subhead", () => {
    render(<LandingPage />);
    expect(
      screen.getByRole("heading", { level: 1, name: LANDING_COPY.headline }),
    ).toBeInTheDocument();
    const lead = screen.getByText(LANDING_COPY.lead);
    expect(lead.tagName).toBe("STRONG");
    expect(lead.parentElement).toHaveTextContent(
      `${LANDING_COPY.lead} ${LANDING_COPY.subhead}`,
    );
  });

  it("names the time lists in lowercase mid-sentence", () => {
    render(<LandingPage />);
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Today, this week, someday.",
      }),
    ).toBeInTheDocument();
    // Each shot has a light and a dark image
    expect(
      screen.getAllByAltText(
        "Nylon on the web: today, this week and someday side by side, with a sidebar of lists.",
      ).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByAltText("Nylon on iPhone, showing today.").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByText(
        "Swipe to mark done, and a today widget on your Home Screen.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "What you're doing now. Anything still here tomorrow moves on to this week by itself.",
      ),
    ).toBeInTheDocument();
  });

  it("names the three horizons in order", () => {
    render(<LandingPage />);
    const horizons = screen
      .getAllByRole("heading", { level: 3 })
      .slice(0, 3)
      .map((h) => h.textContent);
    expect(horizons).toEqual(["Today", "This week", "Someday"]);
  });

  it("lists every platform", () => {
    render(<LandingPage />);
    for (const name of ["Web", "Web on your phone", "iPhone", "Mac", "Gmail"]) {
      expect(
        screen.getByRole("heading", { level: 3, name }),
      ).toBeInTheDocument();
    }
    expect(
      screen.queryByRole("heading", { level: 3, name: "iPad" }),
    ).not.toBeInTheDocument();
  });

  it("links to the API docs beside privacy and terms", () => {
    render(<LandingPage />);
    const footer = screen.getByRole("navigation", { name: "Footer" });
    expect(footer).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "API" })).toHaveAttribute(
      "href",
      "/docs/api",
    );
    expect(screen.getByRole("link", { name: "Privacy" })).toHaveAttribute(
      "href",
      "/privacy",
    );
    expect(screen.getByRole("link", { name: "Terms" })).toHaveAttribute(
      "href",
      "/terms",
    );
  });

  it("makes no AI claims and uses the Vocabulary", () => {
    const { container } = render(<LandingPage />);
    const text = container.textContent ?? "";
    // "Subtasks" is the Vocabulary's own word, not a "task".
    expect(text).not.toMatch(/\bAI\b|\btasks?\b|Sometime|Completed/);
  });

  it("runs hero, time, the five features, then everywhere", () => {
    render(<LandingPage />);
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual([
      "Time is the structure",
      "Small on purpose",
      "Everywhere you are",
    ]);
    const rows = screen
      .getAllByRole("listitem")
      .filter((li) => li.hasAttribute("data-feature"));
    expect(rows.map((row) => row.getAttribute("data-feature"))).toEqual([
      "add",
      "done",
      "detail",
      "lists",
      "keyboard",
    ]);
    expect(FEATURES.map((f) => f.title)).toEqual([
      "Add in one motion",
      "Done means gone",
      "The open todo",
      "Lists that stay put",
      "Keyboard first",
    ]);
  });

  it("gives each feature a heading, a line and its still in both themes", () => {
    const { container } = render(<LandingPage />);
    for (const feature of FEATURES) {
      const row = container.querySelector(
        `[data-feature="${feature.id}"]`,
      ) as HTMLElement;
      expect(
        within(row).getByRole("heading", { level: 3, name: feature.title }),
      ).toBeInTheDocument();
      expect(within(row).getByText(feature.body)).toBeInTheDocument();
      const images = within(row).getAllByAltText(feature.alt);
      expect(images.map((img) => img.getAttribute("data-mode"))).toEqual([
        "light",
        "dark",
      ]);
      const still = LANDING_STILLS[feature.still];
      for (const img of images) {
        expect(img).toHaveAttribute(
          "srcset",
          `/images/landing/${still.name}-${img.getAttribute("data-mode")}.webp 1x, /images/landing/${still.name}-${img.getAttribute("data-mode")}@2x.webp 2x`,
        );
      }
      // Adding and the open todo are too small to read as a wide crop on a
      // phone, so the phone layout gets the iPhone's.
      const sources = row.querySelectorAll("source");
      if (feature.phoneStill) {
        expect(sources).toHaveLength(2);
        const phone = LANDING_STILLS[feature.phoneStill];
        for (const source of sources) {
          expect(source).toHaveAttribute("media", "(max-width: 639px)");
          expect(source.getAttribute("srcset")).toContain(phone.name);
          expect(source).toHaveAttribute("width", String(phone.width));
          expect(source).toHaveAttribute("height", String(phone.height));
        }
      } else {
        expect(sources).toHaveLength(0);
      }
    }
  });

  // Principle 8: every image has its size before it loads, so nothing shifts.
  it("sizes every image as its file is", () => {
    const { container } = render(<LandingPage />);
    const images = [...container.querySelectorAll("img")];
    expect(images.length).toBeGreaterThan(0);
    const byName = Object.fromEntries(
      Object.values(LANDING_STILLS).map((s) => [s.name, s]),
    );
    for (const img of images) {
      const still = byName[img.getAttribute("data-still") ?? ""];
      expect(still, img.getAttribute("src") ?? "").toBeDefined();
      expect(img).toHaveAttribute("width", String(still.width));
      expect(img).toHaveAttribute("height", String(still.height));
      expect(img.getAttribute("src")).toBe(
        `/images/landing/${still.name}-${img.getAttribute("data-mode")}.webp`,
      );
    }
  });

  it("loads the hero eagerly in the visitor's theme only, and the rest lazily", () => {
    const { container } = render(
      <HintsProvider
        hints={{
          colorScheme: "dark",
          timeZone: "UTC",
          reducedMotion: "no-preference",
        }}
      >
        <LandingPage />
      </HintsProvider>,
    );
    const eager = [...container.querySelectorAll('img[loading="eager"]')].map(
      (img) =>
        `${img.getAttribute("data-still")}-${img.getAttribute("data-mode")}`,
    );
    expect(eager).toEqual(["board-dark", "phone-dark"]);
    for (const img of container.querySelectorAll('img[loading="eager"]')) {
      expect(img).toHaveAttribute("fetchpriority", "high");
    }
  });

  it("shows the board's keys as keycaps beside Keyboard first", () => {
    render(<LandingPage />);
    const keys = screen.getByRole("list", { name: "Keys" });
    const items = within(keys).getAllByRole("listitem");
    expect(items.map((li) => li.lastChild?.textContent)).toEqual(
      KEYBOARD_COMMANDS.map((c) => c.label),
    );
    expect(KEYBOARD_COMMANDS.map((c) => c.label)).toEqual([
      "Next todo",
      "Step in, or open",
      "Step out, or close",
      "Mark done",
      "Pin or unpin",
      "Search and commands",
    ]);
    // Each key is its own keycap; symbols are drawn as named icons.
    expect(keys.querySelectorAll("kbd").length).toBe(7);
    expect(
      within(keys).getByRole("img", { name: "Return" }),
    ).toBeInTheDocument();
  });

  it("shows the Mac menu bar popover and quick add in Everywhere you are", () => {
    render(<LandingPage />);
    const section = screen
      .getByRole("heading", { level: 2, name: "Everywhere you are" })
      .closest("section") as HTMLElement;
    for (const alt of [MAC_TODAY_ALT, MAC_QUICK_ADD_ALT]) {
      expect(
        within(section)
          .getAllByAltText(alt)
          .map((img) => img.getAttribute("data-mode")),
      ).toEqual(["light", "dark"]);
    }
    expect(
      within(section).getAllByAltText("Nylon on iPhone, showing today."),
    ).toHaveLength(2);
  });

  // PRINCIPLES.md Vocabulary, Copy and Settled "Case".
  it("uses the Vocabulary and sentence case in every string", () => {
    const { container } = render(<LandingPage />);
    const strings = [
      ...[...container.querySelectorAll("h1, h2, h3, p, li, a, button")].map(
        (el) => el.textContent ?? "",
      ),
      ...[...container.querySelectorAll("img")].map(
        (img) => img.getAttribute("alt") ?? "",
      ),
    ];
    const not =
      /\b(?:tasks?|This Week|Sometime|buckets?|custom lists|boards|Sticky|Completed|complete|Due date|deadline|Recurring|Steps|Resources|URLs)\b/;
    for (const text of strings) expect(text).not.toMatch(not);

    // Headings: only the first word, and names, take a capital.
    const names = new Set([
      "Nylon",
      "Today",
      "Someday",
      "Mac",
      "iPhone",
      "Gmail",
      "Web",
    ]);
    for (const heading of container.querySelectorAll("h2, h3")) {
      const [, ...rest] = (heading.textContent ?? "").split(/\s+/);
      for (const word of rest) {
        if (/^[A-Z]/.test(word))
          expect(names, heading.textContent ?? "").toContain(word);
      }
    }
    // The time lists are lowercase mid-sentence.
    for (const text of strings) {
      const sentences = text.split(/(?<=[.!?“])\s+/);
      for (const sentence of sentences) {
        expect(sentence.slice(1)).not.toMatch(/\b(?:This week|Someday)\b/);
      }
    }
  });
});
