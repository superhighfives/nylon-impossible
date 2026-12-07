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
 * A clip is read without sound or captions, so each shows what makes it
 * move: a drawn pointer glides to what's clicked (installPointer), each
 * change gets a beat to land before the next, and the last moments fade
 * back to the first frame, so the loop never jumps. Record on macOS: the
 * board's text is the system font, and anywhere else that's a stand-in
 * (assertClipFont).
 *
 * Only Playwright's `Page` type is imported, so a throwaway smoke spec can
 * record the same scenes against a PR's preview.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  LANDING_CLIP_FADE,
  LANDING_CLIPS,
  LANDING_STILLS,
  type LandingClip,
  type LandingClipKey,
  type LandingMode,
  type LandingStill,
} from "@nylon-impossible/shared/landing-media";
import type {
  BrowserContext,
  BrowserContextOptions,
  Locator,
  Page,
} from "playwright";
import { column } from "./landing-states";

/**
 * The wide board the clips are recorded on: manifest.json's `desktop`
 * shot, 1440×900 at 2×. Chromium's screencast sends frames at the page's
 * size in CSS px, whatever its device scale, so a clip is recorded on a
 * 2880×1800 page at 1× with the document zoomed to 2 (clipPageSetup): the
 * board lays out at 1440×900 and draws at 2×, as the stills do.
 */
export const CLIP_VIEWPORT = { width: 1440, height: 900, scale: 2 };

/** The board's window for a clip: its still's, or the `desktop` shot's. */
export function clipViewport(key: LandingClipKey): {
  width: number;
  height: number;
} {
  const still: LandingStill = LANDING_STILLS[LANDING_CLIPS[key].still];
  return still.viewport ?? CLIP_VIEWPORT;
}

/** Size the page to a clip's window, at 2× (clipPageSetup's zoom). */
export async function sizeForClip(
  page: Page,
  key: LandingClipKey,
): Promise<void> {
  const { width, height } = clipViewport(key);
  await page.setViewportSize({
    width: width * CLIP_VIEWPORT.scale,
    height: height * CLIP_VIEWPORT.scale,
  });
}

/**
 * The board's text is the system font, which is SF only on Apple's
 * platforms; elsewhere Chromium falls back to whatever the machine has
 * (DejaVu Sans on Ubuntu), and the clips stop looking like Nylon. Throws
 * off macOS, so a capture there keeps the committed clips.
 */
export function assertClipFont(platform: string = process.platform): void {
  if (platform !== "darwin") {
    throw new Error(
      `The landing clips and stills are recorded on macOS, where the board's system font is SF; this is ${platform}`,
    );
  }
}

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
  /**
   * Where the drawn pointer rests, in the board's CSS px, when the scene
   * clicks anything. It starts and ends there, so the fade back to the
   * first frame doesn't move it. Keyboard first has none.
   */
  pointer?: { x: number; y: number };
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

/** How long the drawn pointer takes to reach what it clicks, in ms. */
const POINTER_GLIDE = 550;

/**
 * Draw a pointer on the page, resting at `at` (CSS px): an arrow, in the
 * document so the screencast records it, above everything and never hit.
 * `window.__nylonPointer` glides it to a point and presses it; the real
 * mouse follows it (pointTo), so rows tint under it as they would.
 */
export async function installPointer(
  page: Page,
  at: { x: number; y: number },
): Promise<void> {
  await page.evaluate(
    ({ x, y, glide }) => {
      document.getElementById("nylon-pointer")?.remove();
      const el = document.createElement("div");
      el.id = "nylon-pointer";
      el.setAttribute("aria-hidden", "true");
      el.innerHTML =
        '<svg width="22" height="28" viewBox="0 0 22 28" style="display:block;transform-origin:3px 3px;transition:transform 120ms ease-out"><path d="M3 2.5v20.2l5.1-4.9 3.4 7.9 3.6-1.5-3.4-7.8H19z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
      Object.assign(el.style, {
        position: "fixed",
        left: "0",
        top: "0",
        zIndex: "2147483647",
        pointerEvents: "none",
        filter: "drop-shadow(0 1px 1.5px rgb(0 0 0 / 0.3))",
        transform: `translate(${x - 3}px, ${y - 3}px)`,
        transition: `transform ${glide}ms cubic-bezier(0.3, 0, 0.2, 1)`,
      });
      document.body.append(el);
      const arrow = el.firstElementChild as SVGElement;
      (window as unknown as Record<string, unknown>).__nylonPointer = {
        to(tx: number, ty: number) {
          el.style.transform = `translate(${tx - 3}px, ${ty - 3}px)`;
        },
        press(down: boolean) {
          arrow.style.transform = down ? "scale(0.82)" : "";
        },
      };
    },
    { ...at, glide: POINTER_GLIDE },
  );
}

/**
 * Glide the drawn pointer to a point (CSS px), then bring the real mouse
 * there, so hover follows it. Without a drawn pointer, only the mouse moves.
 */
async function glideTo(page: Page, x: number, y: number) {
  const moved = await page.evaluate(
    ({ x, y }) => {
      const pointer = (window as unknown as Record<string, unknown>)
        .__nylonPointer as { to: (x: number, y: number) => void } | undefined;
      pointer?.to(x, y);
      return Boolean(pointer);
    },
    { x, y },
  );
  if (moved) await sleep(POINTER_GLIDE);
  await page.mouse.move(x * CLIP_VIEWPORT.scale, y * CLIP_VIEWPORT.scale);
}

/** Glide to a target's centre (or `dx` px into it from its left edge). */
async function pointTo(page: Page, target: Locator, dx?: number) {
  const box = await target.boundingBox();
  if (!box) throw new Error(`Nothing to point at: ${target}`);
  const zoom = CLIP_VIEWPORT.scale;
  const x = (box.x + (dx === undefined ? box.width / 2 : dx * zoom)) / zoom;
  const y = (box.y + box.height / 2) / zoom;
  await glideTo(page, x, y);
}

/** Glide to a target and click it, with the drawn pointer pressing. */
export async function click(page: Page, target: Locator, dx?: number) {
  await pointTo(page, target, dx);
  const press = (down: boolean) =>
    page.evaluate((down) => {
      const pointer = (window as unknown as Record<string, unknown>)
        .__nylonPointer as { press: (down: boolean) => void } | undefined;
      pointer?.press(down);
    }, down);
  await press(true);
  await page.mouse.down();
  await sleep(90);
  await page.mouse.up();
  await press(false);
}

/** Send the drawn pointer back to where it rests. */
function park(scene: () => ClipScene): ClipStep["run"] {
  return async (page) => {
    const at = scene().pointer;
    if (at) await glideTo(page, at.x, at.y);
  };
}

function composer(page: Page) {
  return column(page, "This week").getByRole("textbox", {
    name: "New todo in this week",
  });
}

async function focusComposer(page: Page) {
  await click(page, composer(page), 40);
}

async function typeNewTodo(page: Page) {
  await composer(page).pressSequentially(NEW_TODO, { delay: 55 });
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

const LISBON = "Plan Lisbon trip";
const SUBTASK = "Buy a travel adapter";

const sheet = (page: Page) => page.getByRole("dialog", { name: "Todo" });

async function openLisbon(page: Page, glide = true) {
  const row = column(page, "This week").getByRole("button", {
    name: LISBON,
    exact: true,
  });
  if (glide) {
    // The first click selects the row, the second opens it.
    await click(page, row, 60);
    await sleep(250);
    await click(page, row, 60);
  } else {
    await row.click();
    await row.click();
  }
  await sheet(page).waitFor({ state: "visible" });
}

const subtask = (page: Page) =>
  sheet(page).getByRole("button", { name: SUBTASK, exact: true });

/** The board's key for each command Keyboard first presses. */
const KEY_FOR: Record<string, string> = {
  next: "j",
  open: "Enter",
  back: "Escape",
  done: "x",
  palette: "ControlOrMeta+k",
};

const scene = (key: LandingClipKey) => () =>
  CLIP_SCENES.find((s) => s.clip === key) as ClipScene;

/*
 * Each scene holds still for a second before anything moves, so the
 * picture reads first; gives each change at least a second and a half to
 * land; and ends with the pointer back where it started, still, before the
 * fade.
 */
export const CLIP_SCENES: ClipScene[] = [
  {
    // The hero: a todo typed into this week lands there, then one in today
    // is marked done and leaves.
    clip: "hero",
    pointer: { x: 1180, y: 620 },
    steps: [
      { at: 1.0, run: focusComposer },
      { at: 1.8, run: typeNewTodo },
      { at: 4.0, run: (page) => page.keyboard.press("Enter") },
      { at: 5.4, run: tick },
      { at: 7.4, run: park(scene("hero")) },
    ],
    undo: async (page) => {
      await untick(page);
      await deleteNewTodo(page);
    },
  },
  {
    // Add in one motion: typed into the composer, the date turns into a
    // chip as it's typed, and the todo lands with it.
    clip: "add",
    pointer: { x: 560, y: 560 },
    steps: [
      { at: 1.0, run: focusComposer },
      { at: 1.8, run: typeNewTodo },
      { at: 4.2, run: (page) => page.keyboard.press("Enter") },
      { at: 5.0, run: park(scene("add")) },
    ],
    undo: deleteNewTodo,
  },
  {
    // Done means gone: ticked, it leaves; Undo brings it back, so the clip
    // ends as it began.
    clip: "done",
    pointer: { x: 760, y: 560 },
    steps: [
      { at: 1.0, run: tick },
      {
        at: 3.6,
        run: (page) =>
          click(page, toast(page).getByRole("button", { name: "Undo" })),
      },
      { at: 5.2, run: park(scene("done")) },
    ],
    undo: async (page) => {
      if (await toast(page).isVisible()) await untick(page);
    },
  },
  {
    // The open todo: Plan Lisbon trip's sheet opens, a subtask is ticked
    // off in it, and it closes on a row that counts it.
    clip: "detail",
    pointer: { x: 900, y: 760 },
    steps: [
      { at: 1.0, run: (page) => openLisbon(page) },
      { at: 3.4, run: (page) => click(page, subtask(page)) },
      {
        at: 5.4,
        run: (page) =>
          click(page, sheet(page).getByRole("button", { name: "Close" })),
      },
      { at: 6.6, run: park(scene("detail")) },
    ],
    undo: async (page) => {
      if (!(await sheet(page).isVisible())) await openLisbon(page, false);
      if ((await subtask(page).getAttribute("aria-pressed")) === "true") {
        await subtask(page).click();
      }
      await page.keyboard.press("Escape");
    },
  },
  {
    // Lists that stay put: picked in the sidebar, each list's column comes
    // into view beside the time lists; Today brings them back.
    clip: "lists",
    pointer: { x: 150, y: 440 },
    steps: [
      { at: 1.0, run: (page) => pickList(page, "Groceries") },
      { at: 3.0, run: (page) => pickList(page, "Studio") },
      { at: 5.0, run: (page) => pickList(page, "Today") },
      { at: 6.4, run: park(scene("lists")) },
    ],
  },
  {
    // Keyboard first: each key at the time LANDING_CLIPS gives it, so the
    // page's keycaps light in step. No pointer: the keys do it all.
    clip: "keyboard",
    steps: LANDING_CLIPS.keyboard.keys.map(({ command, at }) => ({
      at,
      run: (page: Page) => page.keyboard.press(KEY_FOR[command]),
    })),
    undo: async (page) => {
      await page.keyboard.press("Escape");
      // Bring the todo marked done back.
      await page.keyboard.press("z");
    },
  },
];

const sidebar = (page: Page) =>
  page.getByRole("complementary", { name: "Sidebar" });

async function pickList(page: Page, name: string) {
  await click(
    page,
    sidebar(page)
      .getByRole("navigation", { name: "Lists" })
      .getByRole("button", { name, exact: true }),
    40,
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
  if (scene.pointer) {
    await installPointer(page, scene.pointer);
    await page.mouse.move(
      scene.pointer.x * CLIP_VIEWPORT.scale,
      scene.pointer.y * CLIP_VIEWPORT.scale,
    );
  }
  const cdp = await page.context().newCDPSession(page);
  const frames: Frame[] = [];
  let first: number | undefined;
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const stamp = metadata.timestamp ?? Date.now() / 1000;
    first ??= stamp;
    frames.push({ data: Buffer.from(data, "base64"), t: stamp - first });
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  const area = clipViewport(scene.clip);
  await cdp.send("Page.startScreencast", {
    format: "jpeg",
    quality: 95,
    maxWidth: area.width * CLIP_VIEWPORT.scale,
    maxHeight: area.height * CLIP_VIEWPORT.scale,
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
  await page.evaluate(() => document.getElementById("nylon-pointer")?.remove());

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
  const area = clipViewport(key);
  const full = {
    left: 0,
    top: 0,
    width: area.width * CLIP_VIEWPORT.scale,
    height: area.height * CLIP_VIEWPORT.scale,
  };
  const crop = "crop" in still ? still.crop : full;
  const cut = `crop=${crop.width}:${crop.height}:${crop.left}:${crop.top}`;
  const input = ["-f", "concat", "-safe", "0", "-i", "frames.txt"];
  // The last LANDING_CLIP_FADE seconds dissolve into the first frame, held,
  // so the loop's end is its start.
  const fadeFrames = Math.round(LANDING_CLIP_FADE * CLIP_FPS);
  const loopFade = (size: string) =>
    [
      `[0:v]${cut},scale=${size}:flags=lanczos,fps=${CLIP_FPS},format=yuv420p,trim=duration=${clip.duration},setpts=PTS-STARTPTS,split[body][head]`,
      `[head]trim=end_frame=1,loop=loop=${fadeFrames - 1}:size=1:start=0,setpts=N/${CLIP_FPS}/TB[first]`,
      `[body][first]xfade=transition=fade:duration=${LANDING_CLIP_FADE}:offset=${clip.duration - LANDING_CLIP_FADE}[out]`,
    ].join(";");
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
        "-filter_complex",
        loopFade(size),
        "-map",
        "[out]",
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
