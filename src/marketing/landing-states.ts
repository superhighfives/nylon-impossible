/**
 * The web states the landing page's feature rows show (#968), each driven
 * from the signed-in wide board (1440×900 at 2×, the `desktop` shot's
 * viewport) over the seeded demo data. generate.ts screenshots each into
 * `source/web-landing-<name>-<mode>.png`; writeLandingImages then crops them
 * (src/shared/src/landing-media.ts).
 *
 * Only Playwright's `Page` type is imported, so a throwaway smoke spec can
 * drive the same states against a PR's preview.
 */

import type { Page } from "playwright";

export interface LandingState {
  /** `web-landing-<name>` in source/. */
  name: string;
  /** Put the board in this state. The page is on the loaded wide board. */
  run: (page: Page) => Promise<void>;
  /** Keep focus where `run` left it (the composer, the keyboard's row). */
  keepFocus?: boolean;
  /** Put back what `run` changed, after the screenshot. */
  undo?: (page: Page) => Promise<void>;
}

const wide = (page: Page) => page.locator('[data-layout="wide"]');

export function column(page: Page, name: string) {
  return wide(page)
    .locator("section[data-column]")
    .filter({
      has: page.getByRole("heading", { level: 2, name, exact: true }),
    });
}

export const LANDING_STATES: LandingState[] = [
  {
    // Add in one motion: the composer holds a phrase with a day in it.
    name: "add",
    keepFocus: true,
    run: async (page) => {
      const field = column(page, "This week").getByRole("textbox", {
        name: "New todo in this week",
      });
      await field.click();
      await field.pressSequentially("Call the dentist friday", { delay: 20 });
    },
    undo: async (page) => {
      await page.keyboard.press("Escape");
    },
  },
  {
    // Done means gone: the todo has left, and the Undo toast shows.
    name: "done",
    run: async (page) => {
      await column(page, "Today")
        .getByRole("button", {
          name: "Mark “Call Mum about Sunday lunch” done",
        })
        .click();
      await page
        .getByRole("region", { name: "Notifications" })
        .getByRole("dialog", { name: "Done" })
        .waitFor({ state: "visible" });
    },
    undo: async (page) => {
      const undo = page
        .getByRole("region", { name: "Notifications" })
        .getByRole("dialog", { name: "Done" })
        .getByRole("button", { name: "Undo" });
      await undo.click();
      await column(page, "Today")
        .getByRole("button", {
          name: "Call Mum about Sunday lunch",
          exact: true,
        })
        .waitFor({ state: "visible" });
    },
  },
  {
    // The open todo: its sheet, beside This week.
    name: "detail",
    run: async (page) => {
      const row = column(page, "This week").getByRole("button", {
        name: "Plan Lisbon trip",
        exact: true,
      });
      await row.click();
      await row.click();
      await page
        .getByRole("dialog", { name: "Todo" })
        .waitFor({ state: "visible" });
    },
  },
  {
    // Lists that stay put: a list picked in the sidebar, its column in view.
    name: "lists",
    run: async (page) => {
      await page
        .getByRole("complementary", { name: "Sidebar" })
        .getByRole("navigation", { name: "Lists" })
        .getByRole("button", { name: "Groceries", exact: true })
        .click();
      await column(page, "Groceries").waitFor({ state: "visible" });
    },
  },
  {
    // Keyboard first: a row selected from the keyboard, with its bar and
    // the column's outline.
    name: "keyboard",
    keepFocus: true,
    run: async (page) => {
      for (const key of ["j", "j", "j"]) {
        await page.keyboard.press(key);
        await page.waitForTimeout(150);
      }
    },
  },
];
