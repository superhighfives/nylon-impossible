/**
 * The landing page's looping clips (#968, slice 2), recorded from the wide
 * board over the seeded demo data, like the stills (landing-states.ts).
 *
 * Each clip is a scene: steps run at fixed times from the first frame, so
 * a clip's timing is known to the page (Keyboard first's keycaps light in
 * time with the keys in LANDING_CLIPS). recordClip takes Chromium's
 * screencast, which sends a frame each time the page repaints, with its
 * time; encodeClip turns the frames into H.264 MP4 at 1× and 2×, cut to the
 * clip's still's region (src/shared/src/landing-media.ts), and writes the
 * first frame as a PNG for the poster (landing.ts makes it WebP).
 *
 * Only Playwright's `Page` type is imported, so a throwaway smoke spec can
 * record the same scenes against a PR's preview.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  LANDING_CLIPS,
  LANDING_STILLS,
  type LandingClip,
  type LandingClipKey,
  type LandingMode,
} from "@nylon-impossible/shared/landing-media";
import type { BrowserContext, BrowserContextOptions, Page } from "playwright";
import { column } from "./landing-states";

/**
 * The wide board the clips are recorded on: manifest.json's `desktop`
 * shot, 1440×900 at 2×. Chromium's screencast sends frames at the page's
 * size in CSS px, whatever its device scale, so a clip is recorded on a
 * 2880×1800 page at 1× with the document zoomed to 2 (clipPageSetup): the
 * board lays out at 1440×900 and draws at 2×, as the stills do.
 */
export const CLIP_VIEWPORT = { width: 1440, height: 900, scale: 2 };

/** The context a clip is recorded in. */
export function clipContextOptions(
  mode: LandingMode,
  timeZone: string,
): BrowserContextOptions {
  return {
    viewport: {
      width: CLIP_VIEWPORT.width * CLIP_VIEWPORT.scale,
      height: CLIP_VIEWPORT.height * CLIP_VIEWPORT.scale,
    },
    deviceScaleFactor: 1,
    colorScheme: mode,
    timezoneId: timeZone,
    locale: "en-US",
  };
}

/**
 * Zoom every document in the context to 2. Zoom scales viewport units too,
 * so the one the wide board uses for placement, the palette's `16dvh` top,
 * is halved back.
 */
export async function clipPageSetup(context: BrowserContext): Promise<void> {
  const zoom = CLIP_VIEWPORT.scale;
  const css = `html { zoom: ${zoom}; } .top-\\[16dvh\\] { top: ${16 / zoom}dvh !important; }`;
  // A string, not a function: tsx would wrap a named function in a helper
  // the page doesn't have.
  await context.addInitScript({
    content: `document.addEventListener("DOMContentLoaded", function () {
      var style = document.createElement("style");
      style.textContent = ${JSON.stringify(css)};
      document.head.append(style);
    }, { once: true });`,
  });
}

/** A clip's playback rate. */
export const CLIP_FPS = 30;

export interface ClipStep {
  /** Seconds from the clip's first frame. */
  at: number;
  run: (page: Page) => Promise<void>;
}

export interface ClipScene {
  clip: LandingClipKey;
  steps: ClipStep[];
  /** Put back what the steps changed, after the recording. */
  undo?: (page: Page) => Promise<void>;
}

const NEW_TODO = "Call the dentist friday";
/** What the board makes of it: "friday" becomes the due date. */
const NEW_TODO_TITLE = "Call the dentist";
const TICKED = "Call Mum about Sunday lunch";

const toast = (page: Page) =>
  page
    .getByRole("region", { name: "Notifications" })
    .getByRole("dialog", { name: "Done" });

/** Click, then take the pointer away so no row keeps a hover tint. */
async function click(page: Page, target: ReturnType<Page["locator"]>) {
  await target.click();
  await page.mouse.move(0, 0);
}

function composer(page: Page) {
  return column(page, "This week").getByRole("textbox", {
    name: "New todo in this week",
  });
}

async function typeNewTodo(page: Page) {
  const field = composer(page);
  await field.click();
  await page.mouse.move(0, 0);
  await field.pressSequentially(NEW_TODO, { delay: 55 });
}

/**
 * Delete the todo the add scenes made, from the keyboard. A delete is only
 * sent once its Undo toast goes, so dismiss it, then reload to check the
 * server agrees: a reload under the toast kept the todo for every later
 * clip.
 */
async function deleteNewTodo(page: Page) {
  const row = () =>
    column(page, "This week").getByRole("button", {
      name: NEW_TODO_TITLE,
      exact: true,
    });
  await page.keyboard.press("Escape");
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  for (let attempt = 1; attempt <= 3; attempt++) {
    if ((await row().count()) > 0) {
      await row().click();
      await page.keyboard.press("Backspace");
      await row().waitFor({ state: "detached" });
      const toasts = page.getByRole("region", { name: "Notifications" });
      const dismiss = toasts.getByRole("button", { name: "Dismiss" });
      if ((await dismiss.count()) > 0) await dismiss.first().click();
      await toasts
        .getByRole("dialog")
        .first()
        .waitFor({ state: "detached", timeout: 15_000 })
        .catch(() => {});
    }
    await page.waitForTimeout(2000);
    await page.reload();
    await page
      .locator("[data-wide-ready]")
      .waitFor({ state: "attached", timeout: 30_000 });
    await column(page, "Today").getByRole("button").first().waitFor();
    await page.waitForTimeout(1000);
    if ((await row().count()) === 0) return;
  }
  throw new Error(`“${NEW_TODO_TITLE}” is still on the board`);
}

async function tick(page: Page) {
  await click(
    page,
    column(page, "Today").getByRole("button", {
      name: `Mark “${TICKED}” done`,
    }),
  );
  await toast(page).waitFor({ state: "visible" });
}

async function untick(page: Page) {
  if (await toast(page).isVisible()) {
    await toast(page).getByRole("button", { name: "Undo" }).click();
  } else {
    await page.keyboard.press("z");
  }
  await column(page, "Today")
    .getByRole("button", { name: TICKED, exact: true })
    .waitFor({ state: "visible" });
}

/** The board's key for each command Keyboard first presses. */
const KEY_FOR: Record<string, string> = {
  next: "j",
  open: "Enter",
  back: "Escape",
  done: "x",
  pin: "p",
  palette: "ControlOrMeta+k",
};

export const CLIP_SCENES: ClipScene[] = [
  {
    // The hero: a todo typed into this week lands there, then one in today
    // is marked done and leaves.
    clip: "hero",
    steps: [
      { at: 0.8, run: typeNewTodo },
      { at: 3.0, run: (page) => page.keyboard.press("Enter") },
      { at: 4.6, run: tick },
    ],
    undo: async (page) => {
      await untick(page);
      await deleteNewTodo(page);
    },
  },
  {
    // Add in one motion: typed into the composer, and it lands.
    clip: "add",
    steps: [
      { at: 0.6, run: typeNewTodo },
      { at: 2.8, run: (page) => page.keyboard.press("Enter") },
    ],
    undo: deleteNewTodo,
  },
  {
    // Done means gone: ticked, it leaves; Undo brings it back.
    clip: "done",
    steps: [
      { at: 0.8, run: tick },
      {
        at: 3.4,
        run: (page) =>
          click(page, toast(page).getByRole("button", { name: "Undo" })),
      },
    ],
    undo: async (page) => {
      if (await toast(page).isVisible()) await untick(page);
    },
  },
  {
    // The open todo: Plan Lisbon trip's sheet opens, and closes again.
    clip: "detail",
    steps: [
      {
        at: 0.8,
        run: async (page) => {
          const row = column(page, "This week").getByRole("button", {
            name: "Plan Lisbon trip",
            exact: true,
          });
          await row.click();
          await row.click();
          await page.mouse.move(0, 0);
        },
      },
      { at: 5.8, run: (page) => page.keyboard.press("Escape") },
    ],
    undo: (page) => page.keyboard.press("Escape"),
  },
  {
    // Lists that stay put: picked in the sidebar, each list's column comes
    // into view beside the time lists.
    clip: "lists",
    steps: [
      { at: 0.8, run: (page) => pickList(page, "Groceries") },
      { at: 3.2, run: (page) => pickList(page, "Studio") },
    ],
  },
  {
    // Keyboard first: each key at the time LANDING_CLIPS gives it, so the
    // page's keycaps light in step.
    clip: "keyboard",
    steps: LANDING_CLIPS.keyboard.keys.map(({ command, at }) => ({
      at,
      run: (page: Page) => page.keyboard.press(KEY_FOR[command]),
    })),
    undo: async (page) => {
      await page.keyboard.press("Escape");
      // Unpin, then bring the todo marked done back.
      await page.keyboard.press("z");
      await page.keyboard.press("z");
    },
  },
];

async function pickList(page: Page, name: string) {
  await click(
    page,
    page
      .getByRole("complementary", { name: "Sidebar" })
      .getByRole("navigation", { name: "Lists" })
      .getByRole("button", { name, exact: true }),
  );
}

interface Frame {
  data: Buffer;
  /** Seconds from the first frame. */
  t: number;
}

function frameFile(index: number): string {
  return `f${String(index).padStart(5, "0")}.jpg`;
}

const sleep = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

/**
 * Record a scene from the page as it is (loaded, settled, nothing focused)
 * into `framesDir`: one JPEG per repaint, and `frames.txt`, an ffmpeg concat
 * list that holds each frame until the next, and the last until the clip's
 * end.
 */
export async function recordClip(
  page: Page,
  scene: ClipScene,
  framesDir: string,
): Promise<void> {
  const clip: LandingClip = LANDING_CLIPS[scene.clip];
  const cdp = await page.context().newCDPSession(page);
  const frames: Frame[] = [];
  let first: number | undefined;
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const stamp = metadata.timestamp ?? Date.now() / 1000;
    first ??= stamp;
    frames.push({ data: Buffer.from(data, "base64"), t: stamp - first });
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", {
    format: "jpeg",
    quality: 95,
    maxWidth: CLIP_VIEWPORT.width * CLIP_VIEWPORT.scale,
    maxHeight: CLIP_VIEWPORT.height * CLIP_VIEWPORT.scale,
    everyNthFrame: 1,
  });
  // The screencast starts with the page as it is; wait for that frame.
  for (let i = 0; i < 100 && frames.length === 0; i++) await sleep(50);
  if (frames.length === 0) {
    await cdp.detach().catch(() => {});
    throw new Error("The screencast sent no frame");
  }
  const start = Date.now();
  for (const step of scene.steps) {
    await sleep(start + step.at * 1000 - Date.now());
    await step.run(page);
  }
  await sleep(start + clip.duration * 1000 - Date.now());
  await cdp.send("Page.stopScreencast");
  await cdp.detach().catch(() => {});

  rmSync(framesDir, { recursive: true, force: true });
  mkdirSync(framesDir, { recursive: true });
  const kept = frames.filter((f) => f.t < clip.duration);
  const lines = ["ffconcat version 1.0"];
  kept.forEach((frame, i) => {
    const file = frameFile(i);
    writeFileSync(join(framesDir, file), frame.data);
    const until = kept[i + 1]?.t ?? clip.duration;
    lines.push(`file ${file}`, `duration ${(until - frame.t).toFixed(4)}`);
  });
  // The concat demuxer drops the last entry's duration without a repeat.
  lines.push(`file ${frameFile(kept.length - 1)}`);
  writeFileSync(join(framesDir, "frames.txt"), `${lines.join("\n")}\n`);
}

/** H.264 quality (lower is sharper and heavier); see the size test. */
const CRF = 20;

/**
 * Encode a recorded clip (recordClip's `framesDir`) into `outDir`:
 * `<clip>-<mode>.mp4` and `@2x.mp4`, cut to the still's region and sized to
 * it, and `<clip>-<mode>-first.png`, the first frame at 2×, for the poster.
 * Needs `ffmpeg` on the PATH, built with libx264.
 */
export function encodeClip(
  key: LandingClipKey,
  mode: LandingMode,
  framesDir: string,
  outDir: string,
): void {
  const clip: LandingClip = LANDING_CLIPS[key];
  const still = LANDING_STILLS[clip.still];
  const full = {
    left: 0,
    top: 0,
    width: CLIP_VIEWPORT.width * CLIP_VIEWPORT.scale,
    height: CLIP_VIEWPORT.height * CLIP_VIEWPORT.scale,
  };
  const crop = "crop" in still ? still.crop : full;
  const cut = `crop=${crop.width}:${crop.height}:${crop.left}:${crop.top}`;
  const input = ["-f", "concat", "-safe", "0", "-i", "frames.txt"];
  mkdirSync(outDir, { recursive: true });
  for (const density of [1, 2] as const) {
    const out = join(
      outDir,
      `${clip.name}-${mode}${density === 2 ? "@2x" : ""}.mp4`,
    );
    const size = `${still.width * density}:${still.height * density}`;
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-loglevel",
        "error",
        ...input,
        "-vf",
        `${cut},scale=${size}:flags=lanczos,fps=${CLIP_FPS},format=yuv420p`,
        "-t",
        String(clip.duration),
        "-c:v",
        "libx264",
        "-preset",
        "slow",
        "-tune",
        "animation",
        "-crf",
        String(CRF),
        "-movflags",
        "+faststart",
        "-an",
        out,
      ],
      { cwd: framesDir, stdio: "inherit" },
    );
  }
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-loglevel",
      "error",
      ...input,
      "-vf",
      cut,
      "-frames:v",
      "1",
      join(outDir, `${clip.name}-${mode}-first.png`),
    ],
    { cwd: framesDir, stdio: "inherit" },
  );
}
