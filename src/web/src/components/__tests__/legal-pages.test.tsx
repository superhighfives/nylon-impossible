import { render, screen, within } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

// Google's OAuth verification and the Workspace Marketplace listing (#924)
// read these pages: the privacy policy has to say what the Gmail add-on reads
// and stores and carry the Limited Use statement, and the support URL has to
// work signed out. A later copy pass mustn't drop either.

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
  it("has a Gmail add-on section after Services the app relies on", async () => {
    await renderRoute("privacy");
    const headings = screen
      .getAllByRole("heading", { level: 2 })
      .map((h) => h.textContent);
    expect(headings.indexOf("Gmail add-on")).toBe(
      headings.indexOf("Services the app relies on") + 1,
    );
  });

  it("says what the add-on reads and stores, that bodies aren't read, and how to remove it", async () => {
    await renderRoute("privacy");
    const section = screen.getByRole("heading", { name: "Gmail add-on" })
      .parentElement as HTMLElement;
    const text = section.textContent ?? "";
    expect(text).toContain(
      "it reads that email's subject, sender and date from Google",
    );
    expect(text).toContain(
      "It never reads the body of an email or any other email.",
    );
    expect(text).toContain(
      "the app stores your Google account's ID and email address",
    );
    expect(text).toContain(
      "its subject becomes the todo's title and a link to the email is saved with it",
    );
    expect(text).toContain(
      "To remove this data, choose Disconnect Gmail in Settings, or delete your Nylon account.",
    );
  });

  it("carries the Limited Use statement, linking to Google's User Data Policy", async () => {
    await renderRoute("privacy");
    const section = screen.getByRole("heading", { name: "Gmail add-on" })
      .parentElement as HTMLElement;
    expect(section).toHaveTextContent(
      "The app's use and transfer of information received from Google APIs adheres to the Google API Services User Data Policy, including the Limited Use requirements.",
    );
    expect(
      within(section).getByRole("link", {
        name: "Google API Services User Data Policy",
      }),
    ).toHaveAttribute(
      "href",
      "https://developers.google.com/terms/api-services-user-data-policy",
    );
  });

  it("shows when it last changed", async () => {
    await renderRoute("privacy");
    expect(screen.getByText("Last updated: December 4, 2026")).toBeVisible();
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
