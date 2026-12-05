import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { APP_STORE_URL, LANDING_COPY, LandingPage } from "../LandingPage";

vi.mock("@clerk/tanstack-react-start", () => ({
  SignInButton: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  SignUpButton: ({ children }: { children: ReactNode }) => (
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
  it("offers Create account and the App Store, and no longer says coming soon", () => {
    render(<LandingPage />);
    expect(screen.queryByText("Coming soon")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Create account" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Download on the App Store" }),
    ).toHaveAttribute("href", APP_STORE_URL);
    expect(screen.getAllByRole("button", { name: "Sign in" }).length).toBe(1);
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
    expect(text).not.toMatch(/\bAI\b|task|Sometime|Completed/);
  });
});
