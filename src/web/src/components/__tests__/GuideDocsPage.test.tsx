import { parseTodoDate } from "@nylon-impossible/shared/todo-date";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { GuideDocsPage, TYPED_DATE_EXAMPLES } from "../GuideDocsPage";
import { GROUPS, visibleCommands } from "../wide/commands";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...props }: { to: string; children: ReactNode }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

// Wednesday, December 16 2026, in UTC: every example resolves from here.
const NOW = new Date("2026-12-16T12:00:00Z");
const DUE: Record<string, string | null> = {
  "Due tomorrow": "2026-12-17",
  "Due today": "2026-12-16",
  "Due Friday": "2026-12-18",
  "Due next Monday": "2026-12-21",
  "Due October 30": "2027-10-30",
  "No due day": null,
};

describe("GuideDocsPage", () => {
  it("has its sections, in order", () => {
    render(<GuideDocsPage />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Guide",
    );
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual([
      "Today, this week, someday",
      "Adding todos",
      "Typed dates",
      "Done",
      "Lists",
      "Due and repeat",
      "Subtasks and notes",
      "Keyboard shortcuts",
      "iPhone and Mac",
      "Settings",
    ]);
  });

  it("gives each typed date the due day the parser sets", () => {
    for (const { typed, result } of TYPED_DATE_EXAMPLES) {
      expect(result in DUE, result).toBe(true);
      const due = parseTodoDate(typed, { now: NOW }).dueDay;
      expect(due?.toISOString().slice(0, 10) ?? null, typed).toBe(DUE[result]);
    }
  });

  it("lists every shortcut a signed-in account has, and no admin ones", () => {
    render(<GuideDocsPage />);
    for (const group of GROUPS) {
      expect(
        screen.getByRole("heading", { level: 3, name: group }),
      ).toBeInTheDocument();
    }
    for (const command of visibleCommands(false)) {
      expect(screen.getAllByText(command.label).length).toBeGreaterThan(0);
    }
    expect(screen.queryByText("Send feedback")).not.toBeInTheDocument();
  });

  it("links to the API docs", () => {
    render(<GuideDocsPage />);
    for (const link of screen.getAllByRole("link", { name: "API" })) {
      expect(link).toHaveAttribute("href", "/docs/api");
    }
  });
});
