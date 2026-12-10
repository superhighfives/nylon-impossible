import { render, screen, within } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

// The support URL has to work signed out, like privacy and terms.

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    options,
  }),
  Link: ({ to, children, ...props }: { to: string; children: ReactNode }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

async function renderRoute(path: "privacy" | "support") {
  const { Route } = (await import(`../../routes/${path}.tsx`)) as {
    Route: { options: { component: ComponentType } };
  };
  const Page = Route.options.component;
  return render(<Page />);
}

describe("/privacy", () => {
  it("shows when it last changed", async () => {
    await renderRoute("privacy");
    expect(screen.getByText("Last updated: December 9, 2026")).toBeVisible();
  });
});

describe("/support", () => {
  it("gives the contact email and links to privacy and terms", async () => {
    const { container } = await renderRoute("support");
    expect(
      screen.getByRole("heading", { level: 1, name: "Support" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "hi@charliegleason.com" }),
    ).toHaveAttribute("href", "mailto:hi@charliegleason.com");
    const body = container.querySelector("p") as HTMLElement;
    expect(
      within(body).getByRole("link", { name: "privacy policy" }),
    ).toHaveAttribute("href", "/privacy");
    expect(
      within(body).getByRole("link", { name: "terms of service" }),
    ).toHaveAttribute("href", "/terms");
    expect(screen.queryByText(/Last updated/)).toBeNull();
  });

  it("doesn't need anyone signed in", async () => {
    const source = (await import("../../routes/support.tsx?raw"))
      .default as string;
    expect(source).not.toMatch(/useAuth|useUser|SignedIn|beforeLoad/);
  });
});
