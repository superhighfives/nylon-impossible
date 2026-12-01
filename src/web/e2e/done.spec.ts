import type { Page } from "@playwright/test";
import {
  column,
  expect,
  phonePage,
  reload,
  rowButton,
  test,
  toast,
  watchWrite,
} from "./fixtures";

const TITLE = "Call Mum about Sunday lunch";

// A Done row's button also names where the todo came from ("… Today").
const doneRow = (page: Page) =>
  column(page, "Done").getByRole("button", { name: new RegExp(`^${TITLE}`) });

// Principle 3 and Settled "Completing a todo": a checked todo leaves straight
// away, with Undo. On wide it shows in the Done column (Settled "Wide layout").
test("a todo marked done leaves its list, and Undo brings it back", async ({
  board: page,
  layout,
}) => {
  const today =
    layout === "wide" ? column(page, "Today") : phonePage(page, "Today");
  const check = today.getByRole("button", {
    name: `Mark “${TITLE}” done`,
  });
  await expect(rowButton(today, TITLE)).toBeVisible();

  if (layout === "phone") await check.tap();
  else await check.click();

  await expect(rowButton(today, TITLE)).toHaveCount(0);
  const done = toast(page, "Done");
  await expect(done).toBeVisible();
  if (layout === "wide") {
    await expect(doneRow(page)).toBeVisible();
  }

  const undo = done.getByRole("button", { name: "Undo" });
  if (layout === "phone") await undo.tap();
  else await undo.click();

  await expect(rowButton(today, TITLE)).toBeVisible();
  if (layout === "wide") {
    await expect(doneRow(page)).toHaveCount(0);
  }
});

// #893: a todo checked before its create returns waits for the real id, so
// the check sticks. The create is held open past the check's hold, and the
// page fixture fails the test if any write carries the row's temp- id.
test("a todo checked while it's still saving stays done", async ({
  board: page,
  layout,
  tag,
}) => {
  const title = `Smoke check at once ${tag}`;
  const today = () =>
    layout === "wide" ? column(page, "Today") : phonePage(page, "Today");
  const field =
    layout === "wide"
      ? today().getByRole("textbox", { name: "New todo in today" })
      : page
          .locator('[data-layout="phone"]')
          .getByRole("textbox", { name: "New todo" });
  await page.route("**/todos/smart", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    await route.continue();
  });

  await field.click();
  await field.fill(title);
  // The completion's write, which goes out only once the create returns. A
  // 4xx (the TodoNotFoundError a temp id gets) fails the test here.
  const saved = watchWrite(page, "completed");
  await field.press("Enter");
  const check = today().getByRole("button", { name: `Mark “${title}” done` });
  if (layout === "phone") await check.tap();
  else await check.click();

  await expect(toast(page, "Done")).toBeVisible();
  await expect(rowButton(today(), title)).toHaveCount(0);
  await reload(page, layout, undefined, saved);
  await expect(rowButton(today(), title)).toHaveCount(0);
  if (layout === "wide") {
    await expect(
      column(page, "Done").getByRole("button", {
        name: new RegExp(`^${title}`),
      }),
    ).toBeVisible();
  }
});
