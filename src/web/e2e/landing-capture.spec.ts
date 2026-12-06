// TEMPORARY (#968): capture the landing page's web states against this PR's
// preview, then fail so the smoke job uploads test-results. Reverted before
// the PR is ready.
import { clerk, setupClerkTestingToken } from "@clerk/testing/playwright";
import { buildSeedSql } from "@nylon-impossible/shared/seed-account";
import { test } from "@playwright/test";
import { LANDING_STATES } from "../../marketing/landing-states";
import { email, execute, run } from "./account";

const TZ = "America/Los_Angeles";

for (const mode of ["light", "dark"] as const) {
  test(`landing capture ${mode}`, async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== "wide");
    test.setTimeout(240_000);
    const userId = process.env.SMOKE_USER_ID as string;
    execute(
      buildSeedSql({ userId, email, timeZone: TZ, idPrefix: `smoke-${run}-` }),
    );
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      colorScheme: mode,
      timezoneId: TZ,
      locale: "en-US",
    });
    const page = await context.newPage();
    await setupClerkTestingToken({ page });
    await page.goto("/");
    await clerk.signIn({ page, emailAddress: email });
    const ready = async () => {
      await page.goto("/");
      await page
        .locator("[data-wide-ready]")
        .waitFor({ state: "attached", timeout: 30_000 });
      await page.getByText("Review PR for the sync engine").first().waitFor();
      await page.waitForTimeout(1200);
    };
    const settle = async (keepFocus = false) => {
      if (!keepFocus)
        await page.evaluate(() =>
          (document.activeElement as HTMLElement)?.blur(),
        );
      await page.mouse.move(0, 0);
      await page.waitForTimeout(900);
    };
    await ready();
    await settle();
    await page.screenshot({
      path: testInfo.outputPath(`web-desktop-${mode}.png`),
    });
    for (const state of LANDING_STATES) {
      try {
        await ready();
        await state.run(page as never);
        await settle(state.keepFocus);
        await page.screenshot({
          path: testInfo.outputPath(`web-landing-${state.name}-${mode}.png`),
        });
        await state.undo?.(page as never);
      } catch (err) {
        console.log(`landing ${state.name} ${mode} failed: ${err}`);
      }
    }
    await context.close();
    throw new Error("Upload the landing captures (temporary)");
  });
}
