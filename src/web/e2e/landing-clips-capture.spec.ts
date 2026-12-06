// TEMPORARY (#968): record the landing page's clips against this PR's
// preview, then fail so the smoke job uploads test-results. Reverted before
// the PR is ready.
import { execSync } from "node:child_process";
import { clerk, setupClerkTestingToken } from "@clerk/testing/playwright";
import { buildSeedSql } from "@nylon-impossible/shared/seed-account";
import { test } from "@playwright/test";
import {
  CLIP_SCENES,
  clipContextOptions,
  clipPageSetup,
  encodeClip,
  recordClip,
} from "../../marketing/landing-clips";
import { email, execute, run } from "./account";

const TZ = "America/Los_Angeles";

test.beforeAll(() => {
  execSync(
    "command -v ffmpeg || (sudo apt-get update -qq && sudo apt-get install -y -qq ffmpeg)",
    { stdio: "inherit", timeout: 300_000 },
  );
});

for (const mode of ["light", "dark"] as const) {
  test(`landing clips ${mode}`, async ({ browser }, testInfo) => {
    test.skip(testInfo.project.name !== "wide");
    test.setTimeout(600_000);
    const userId = process.env.SMOKE_USER_ID as string;
    execute(
      buildSeedSql({ userId, email, timeZone: TZ, idPrefix: `smoke-${run}-` }),
    );
    const context = await browser.newContext(clipContextOptions(mode, TZ));
    await clipPageSetup(context as never);
    const page = await context.newPage();
    await setupClerkTestingToken({ page });
    await page.goto("/");
    await clerk.signIn({ page, emailAddress: email });
    const out = testInfo.outputPath("clips");
    for (const scene of CLIP_SCENES) {
      try {
        await page.goto("/");
        await page
          .locator("[data-wide-ready]")
          .waitFor({ state: "attached", timeout: 30_000 });
        await page.getByText("Review PR for the sync engine").first().waitFor();
        await page.waitForTimeout(1200);
        await page.evaluate(() =>
          (document.activeElement as HTMLElement)?.blur(),
        );
        await page.mouse.move(0, 0);
        await page.waitForTimeout(900);
        const frames = testInfo.outputPath(`frames-${scene.clip}`);
        await recordClip(page as never, scene, frames);
        await scene
          .undo?.(page as never)
          .catch((err) =>
            console.log(`undo ${scene.clip} ${mode} failed: ${err}`),
          );
        encodeClip(scene.clip, mode, frames, out);
        // A sharp intermediate, to re-encode from if a clip is too heavy.
        execSync(
          `ffmpeg -y -loglevel error -f concat -safe 0 -i frames.txt -vf fps=30,format=yuv420p -c:v libx264 -preset veryfast -crf 10 -an ${out}/${scene.clip}-${mode}-master.mp4`,
          { cwd: frames, stdio: "inherit" },
        );
        execSync(`rm -rf ${frames}`);
        console.log(`clip ${scene.clip} ${mode} done`);
      } catch (err) {
        console.log(`clip ${scene.clip} ${mode} failed: ${err}`);
        await page
          .screenshot({ path: testInfo.outputPath(`fail-${scene.clip}.png`) })
          .catch(() => {});
      }
    }
    await context.close();
    throw new Error("Upload the landing clips (temporary)");
  });
}
