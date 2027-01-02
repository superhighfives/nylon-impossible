/**
 * The landing page's looping clips (#968, slice 2), recorded from the wide
 * board over the seeded demo data, like the stills (landing-states.ts).
 *
 * Each clip is a scene: steps run at fixed times from the first frame, so
 * a clip's timing is known to the page (Keyboard first's keycaps light in
 * time with the keys in LANDING_CLIPS). recordClip renders the scene a
 * frame at a time: the page's clock and its CSS animations stand still
 * while each frame is shot, then move on exactly 1/30 s. A screencast in
 * real time managed 10 frames a second on CI and less here, so motion
 * stuttered. encodeClip turns the frames into H.264 MP4 at 1× and 2×, cut
 * to the clip's still's region (src/shared/src/landing-media.ts), and
 * writes the first frame as a PNG for the poster (landing.ts makes it WebP).
 *
 * A clip is read without sound or captions, so each shows what makes it
 * move: a soft touch mark glides to what's clicked and presses it
 * (installPointer), each change gets a beat to land before the next, and
 * the loop gets back to its first frame cleanly (LandingClip.loop). Record on macOS: the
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
  LANDING_CLIP_CROSSFADE,
  LANDING_CLIPS,
  LANDING_STILLS,
  type LandingClip,
  type LandingClipKey,
  type LandingCrop,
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
  // A clock recordClip can stop and step. Until it does, time runs as usual.
  await context.clock.install();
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
  /**
   * What happens then. While recording, time stands still until the step
   * returns or calls `pause`, so a step never waits on the page (a toast's
   * timer would never fire): it acts, and `pause`s for whatever it shows.
   */
  run: (page: Page) => Promise<void>;
}

export interface ClipScene {
  clip: LandingClipKey;
  /**
   * Where the touch mark comes from and goes back to, in the board's CSS
   * px, when the scene clicks anything: empty space, where the real mouse
   * hovers nothing. The mark is hidden there, so the first and last frames
   * show none. Keyboard first has none.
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

/** How long the touch mark takes to reach what it clicks, in ms. */
export const POINTER_GLIDE = 550;
/** How long it takes to fade in or out, in ms. */
const POINTER_FADE = 220;
/** How long a press takes to sink or spring back, in ms. */
const POINTER_PRESS = 140;
/** How long the ring spreads from a press, in ms. */
const POINTER_RING = 480;
/** How long a click holds the button down, in ms. */
const PRESS_HOLD = 110;
/** The mark's diameter, in the board's CSS px. */
const POINTER_SIZE = 26;

/**
 * Wait `ms` of the clip's time. recordClip swaps in its own while it
 * records; otherwise (undo, tests) it's a plain wait.
 */
let pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, Math.max(0, ms)));
/** The clip's time, in ms. recordClip swaps in its own while it records. */
let clipNow = () => performance.now();

/** CSS's `cubic-bezier()`: progress 0–1 in, eased progress out. */
function cubicBezier(x1: number, y1: number, x2: number, y2: number) {
  const at = (s: number, p1: number, p2: number) =>
    3 * (1 - s) ** 2 * s * p1 + 3 * (1 - s) * s ** 2 * p2 + s ** 3;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 32; i++) {
      const mid = (lo + hi) / 2;
      if (at(mid, x1, x2) < x) lo = mid;
      else hi = mid;
    }
    return at((lo + hi) / 2, y1, y2);
  };
}

const GLIDE_EASE = cubicBezier(0.3, 0, 0.2, 1);
const EASE = cubicBezier(0.25, 0.1, 0.25, 1);
const EASE_OUT = cubicBezier(0, 0, 0.58, 1);
const RING_EASE = cubicBezier(0.2, 0, 0, 1);

/** A value easing from `from` to `to` over `ms`, from `start`. */
interface Tween {
  from: number;
  to: number;
  start: number;
  ms: number;
  ease: (x: number) => number;
}

function valueAt(t: Tween, now: number): number {
  return t.from + (t.to - t.from) * t.ease((now - t.start) / t.ms);
}

/** Start easing to `to` from wherever `t` is now. */
function retarget(t: Tween, to: number, now: number): Tween {
  return { ...t, from: valueAt(t, now), to, start: now };
}

/**
 * The touch mark, as values of the clip's time. CSS transitions ran on the
 * wall's time, between frames, so a glide arrived early, in uneven steps,
 * and now and then a frame went back (#978). drawMark sets each frame's
 * look from these instead, so nothing on the mark animates by itself.
 */
let mark:
  | {
      x: Tween;
      y: Tween;
      opacity: Tween;
      press: Tween;
      ring?: number;
    }
  | undefined;

/**
 * Draw a touch mark on the page, hidden at `at` (CSS px): a soft disc in
 * the board's ink, above everything and never hit. It glides to a point and
 * presses it, with a ring that spreads from the press. The real mouse
 * follows it (glideTo), so rows tint under it as they would.
 */
export async function installPointer(
  page: Page,
  at: { x: number; y: number },
): Promise<void> {
  const still = (value: number, ms: number, ease = EASE): Tween => ({
    from: value,
    to: value,
    start: 0,
    ms,
    ease,
  });
  mark = {
    x: still(at.x, POINTER_GLIDE, GLIDE_EASE),
    y: still(at.y, POINTER_GLIDE, GLIDE_EASE),
    opacity: still(0, POINTER_FADE),
    press: still(0, POINTER_PRESS, EASE_OUT),
  };
  await page.evaluate(
    ({ size }) => {
      document.getElementById("nylon-pointer")?.remove();
      const el = document.createElement("div");
      el.id = "nylon-pointer";
      el.setAttribute("aria-hidden", "true");
      el.innerHTML = '<div class="ring"></div><div class="dot"></div>';
      const style = document.createElement("style");
      style.textContent = `
        #nylon-pointer { position: fixed; left: 0; top: 0; z-index: 2147483647;
          pointer-events: none; width: ${size}px; height: ${size}px;
          margin: ${-size / 2}px 0 0 ${-size / 2}px; opacity: 0; }
        #nylon-pointer .dot, #nylon-pointer .ring { position: absolute; inset: 0; border-radius: 50%; }
        #nylon-pointer .dot { box-shadow: inset 0 0 0 1.5px color-mix(in srgb, currentColor 38%, transparent),
            0 2px 8px rgb(0 0 0 / 0.12); }
        #nylon-pointer .ring { opacity: 0;
          box-shadow: inset 0 0 0 1.5px color-mix(in srgb, currentColor 45%, transparent); }`;
      el.style.color = getComputedStyle(document.body).color;
      el.append(style);
      document.body.append(el);
    },
    { size: POINTER_SIZE },
  );
  await drawMark(page);
}

/** Set the mark's look for the clip's time now. */
async function drawMark(page: Page): Promise<void> {
  if (!mark) return;
  const now = clipNow();
  const press = valueAt(mark.press, now);
  const ring =
    mark.ring === undefined
      ? 1
      : RING_EASE(Math.min(1, (now - mark.ring) / POINTER_RING));
  await page.evaluate(
    ({ x, y, opacity, press, ring }) => {
      const el = document.getElementById("nylon-pointer");
      if (!el) return;
      el.style.transform = `translate(${x}px, ${y}px)`;
      el.style.opacity = String(opacity);
      const dot = el.querySelector<HTMLElement>(".dot");
      if (dot) {
        dot.style.transform = `scale(${1 - 0.22 * press})`;
        dot.style.background = `color-mix(in srgb, currentColor ${12 + 12 * press}%, transparent)`;
      }
      const spread = el.querySelector<HTMLElement>(".ring");
      if (spread) {
        spread.style.transform = `scale(${0.8 + 1.3 * ring})`;
        spread.style.opacity = String(1 - ring);
      }
    },
    {
      x: valueAt(mark.x, now),
      y: valueAt(mark.y, now),
      opacity: valueAt(mark.opacity, now),
      press,
      ring,
    },
  );
}

/**
 * Glide the touch mark to a point (CSS px), then bring the real mouse
 * there, so hover follows it. Without a mark, only the mouse moves.
 */
async function glideTo(page: Page, x: number, y: number) {
  if (mark) {
    const now = clipNow();
    mark.x = retarget(mark.x, x, now);
    mark.y = retarget(mark.y, y, now);
    mark.opacity = retarget(mark.opacity, 1, now);
    await pause(POINTER_GLIDE);
    await drawMark(page);
  }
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

/** Press or let go of the mark; a press sets a ring spreading. */
function pressMark(down: boolean) {
  if (!mark) return;
  const now = clipNow();
  mark.press = retarget(mark.press, down ? 1 : 0, now);
  if (down) mark.ring = now;
}

/** Glide to a target and click it, with the touch mark pressing. */
export async function click(page: Page, target: Locator, dx?: number) {
  await pointTo(page, target, dx);
  pressMark(true);
  await page.mouse.down();
  await pause(PRESS_HOLD);
  await page.mouse.up();
  pressMark(false);
}

/** Send the touch mark back to where it came from, and fade it out there. */
function park(scene: () => ClipScene): ClipStep["run"] {
  return async (page) => {
    const at = scene().pointer;
    if (!at) return;
    await glideTo(page, at.x, at.y);
    if (mark) mark.opacity = retarget(mark.opacity, 0, clipNow());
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
  for (const key of NEW_TODO) {
    await page.keyboard.type(key);
    await pause(55);
  }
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
    await pause(250);
    await click(page, row, 60);
  } else {
    await row.click();
    await row.click();
    await sheet(page).waitFor({ state: "visible" });
  }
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
      // Timed so the todo leaves as the iPhone beside the clip drops it.
      {
        at: LANDING_CLIPS.hero.phoneDone - (POINTER_GLIDE + PRESS_HOLD) / 1000,
        run: tick,
      },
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

function frameFile(index: number): string {
  return `f${String(index).padStart(5, "0")}.jpg`;
}

const sleep = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

/** How long, in real ms, one step may act before recordClip gives up. */
const STEP_TIMEOUT = 20_000;

/** The part of the page a clip shows, in the page's pixels. */
function clipRegion(key: LandingClipKey) {
  const still: LandingStill = LANDING_STILLS[LANDING_CLIPS[key].still];
  const area = clipViewport(key);
  return "crop" in still && still.crop
    ? still.crop
    : {
        left: 0,
        top: 0,
        width: area.width * CLIP_VIEWPORT.scale,
        height: area.height * CLIP_VIEWPORT.scale,
      };
}

/**
 * Record a scene from the page as it is (loaded, settled, nothing focused)
 * into `framesDir`: one JPEG of the clip's region per 1/30 s of the clip,
 * `f00000.jpg` on.
 *
 * Time is the clip's, not the wall's. The page's clock (clipPageSetup) and
 * its CSS animations stand still while a frame is shot and while a step
 * acts, then both move on 1/30 s, so every frame lands on time however
 * slow the machine. A server's answer still arrives in real time, between
 * frames.
 */
export async function recordClip(
  page: Page,
  scene: ClipScene,
  framesDir: string,
): Promise<void> {
  const clip: LandingClip = LANDING_CLIPS[scene.clip];
  rmSync(framesDir, { recursive: true, force: true });
  mkdirSync(framesDir, { recursive: true });
  // The clip's time, in ms, and the one step waiting on it.
  let now = 0;
  const realNow = clipNow;
  clipNow = () => now;
  mark = undefined;
  if (scene.pointer) {
    await installPointer(page, scene.pointer);
    await page.mouse.move(
      scene.pointer.x * CLIP_VIEWPORT.scale,
      scene.pointer.y * CLIP_VIEWPORT.scale,
    );
  }

  const frameMs = 1000 / CLIP_FPS;
  const total = Math.round(clip.duration * CLIP_FPS);
  const region = clipRegion(scene.clip);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Animation.enable");
  const stand = (playbackRate: number) =>
    cdp.send("Animation.setPlaybackRate", { playbackRate });

  let waiting: { until: number; wake: () => void } | undefined;
  // Settles when the steps next pause or finish, after a wake.
  let settled: (() => void) | undefined;
  const realPause = pause;
  pause = (ms) =>
    new Promise<void>((wake) => {
      waiting = { until: now + ms, wake };
      settled?.();
    });

  let failure: unknown;
  const steps = (async () => {
    for (const step of scene.steps) {
      await pause(step.at * 1000 - now);
      await step.run(page);
    }
  })()
    .catch((err) => {
      failure = err;
    })
    .finally(() => {
      waiting = undefined;
      settled?.();
    });

  try {
    // Stop the clock just ahead of the page's time. The page can read a
    // hair behind the clock's own, and a stop in its past throws, so fall
    // back to a second ahead (nothing is waiting on a timer yet).
    const pageNow = await page.evaluate(() => Date.now());
    await page.clock
      .pauseAt(pageNow + frameMs)
      .catch(() => page.clock.pauseAt(pageNow + 1000));
    await stand(0);
    for (let i = 0; i < total; i++) {
      // Let a step whose time has come act, until it pauses again.
      while (waiting && waiting.until <= now + 0.5) {
        const { wake } = waiting;
        waiting = undefined;
        // A step that waits on the page while time stands still never
        // pauses again: fail the clip rather than hang.
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          new Promise<void>((resolve) => {
            settled = resolve;
            wake();
          }),
          new Promise<void>((_, reject) => {
            timer = setTimeout(
              () =>
                reject(
                  new Error(
                    `A ${scene.clip} step at ${(now / 1000).toFixed(2)}s waited on the page while its time stood still`,
                  ),
                ),
              STEP_TIMEOUT,
            );
          }),
        ]).finally(() => clearTimeout(timer));
        settled = undefined;
        // What the step set off and the page put on a zero timer (a todo
        // list's update after Enter) lands in this frame, not the next.
        await page.clock.runFor(0);
      }
      if (failure) throw failure;
      await drawMark(page);
      writeFileSync(
        join(framesDir, frameFile(i)),
        await page.screenshot({
          type: "jpeg",
          quality: 95,
          caret: "initial",
          clip: {
            x: region.left,
            y: region.top,
            width: region.width,
            height: region.height,
          },
        }),
      );
      // One frame on: the CSS animations for that long, then the clock.
      await stand(1);
      await sleep(frameMs);
      await stand(0);
      await page.clock.runFor(frameMs);
      now += frameMs;
    }
  } finally {
    pause = realPause;
    clipNow = realNow;
    mark = undefined;
    waiting?.wake();
    await stand(1).catch(() => {});
    await page.clock.resume().catch(() => {});
    await steps;
    await cdp.detach().catch(() => {});
    await page
      .evaluate(() => document.getElementById("nylon-pointer")?.remove())
      .catch(() => {});
  }
  if (failure) throw failure;
}

/** H.264 quality (lower is sharper and heavier); see the size test. */
const CRF = 18;

/**
 * Encode a recorded clip (recordClip's `framesDir`) into `outDir`:
 * `<clip>-<mode>.mp4` and `@2x.mp4`, sized to the clip's still, and
 * `<clip>-<mode>-first.png`, the first frame at 2×, for the poster. A
 * "crossfade" clip's first frame fades in over its last
 * LANDING_CLIP_CROSSFADE seconds, so it ends on its first frame and loops
 * onto itself. Each scene holds still for its first second, so the first
 * frame is what the loop picks up from.
 * Needs `ffmpeg` on the PATH, built with libx264.
 */
export function encodeClip(
  key: LandingClipKey,
  mode: LandingMode,
  framesDir: string,
  outDir: string,
): void {
  encodeLoop(key, mode, {
    input: ["-framerate", String(CLIP_FPS), "-i", "f%05d.jpg"],
    cwd: framesDir,
    outDir,
  });
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-loglevel",
      "error",
      "-i",
      "f00000.jpg",
      join(outDir, `${LANDING_CLIPS[key].name}-${mode}-first.png`),
    ],
    { cwd: framesDir, stdio: "inherit" },
  );
}

/**
 * Encode an iPhone clip from its simulator recording (ios-clips.ts), the
 * way encodeClip does a board's frames: the first `duration` seconds, at
 * CLIP_FPS (recordVideo's frames come as the screen changes, not evenly),
 * cut to its still's crop and sized to it, with the same loop, and its
 * first frame, cut the same, beside it.
 */
export function encodeRecordedClip(
  key: LandingClipKey,
  mode: LandingMode,
  recording: string,
  outDir: string,
): void {
  const crop: LandingCrop | undefined = (
    LANDING_STILLS[LANDING_CLIPS[key].still] as LandingStill
  ).crop;
  const cut = crop
    ? `crop=${crop.width}:${crop.height}:${crop.left}:${crop.top}`
    : "null";
  encodeLoop(key, mode, {
    input: ["-i", recording],
    filter: `${cut},fps=${CLIP_FPS}`,
    outDir,
  });
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-loglevel",
      "error",
      "-i",
      recording,
      "-vf",
      cut,
      "-frames:v",
      "1",
      join(outDir, `${LANDING_CLIPS[key].name}-${mode}-first.png`),
    ],
    { stdio: "inherit" },
  );
}

/** The MP4s, at 1× and 2×, from ffmpeg's `input`, with the clip's loop. */
function encodeLoop(
  key: LandingClipKey,
  mode: LandingMode,
  {
    input,
    filter,
    cwd,
    outDir,
  }: { input: string[]; filter?: string; cwd?: string; outDir: string },
): void {
  const clip: LandingClip = LANDING_CLIPS[key];
  const still = LANDING_STILLS[clip.still];
  const fade = LANDING_CLIP_CROSSFADE;
  const from = clip.duration - fade;
  const graph = (size: string) => {
    const base = `[0:v]${filter ? `${filter},` : ""}scale=${size}:flags=lanczos,format=yuv420p,trim=duration=${clip.duration},setpts=PTS-STARTPTS`;
    if (clip.loop === "cut") return `${base}[out]`;
    // The first frame, held for the fade and laid over the end. It's fully
    // in by the last frame, so the loop lands on what it starts with.
    return [
      `${base},split[a][b]`,
      `[b]trim=end_frame=1,loop=loop=${Math.round(fade * CLIP_FPS) - 1}:size=1:start=0,setpts=N/${CLIP_FPS}/TB+${from}/TB,format=yuva420p,fade=t=in:st=${from}:d=${fade - 1 / CLIP_FPS}:alpha=1[first]`,
      "[a][first]overlay=eof_action=pass,format=yuv420p[out]",
    ].join(";");
  };
  mkdirSync(outDir, { recursive: true });
  for (const density of [1, 2] as const) {
    const out = join(
      outDir,
      `${clip.name}-${mode}${density === 2 ? "@2x" : ""}.mp4`,
    );
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-loglevel",
        "error",
        ...input,
        "-filter_complex",
        graph(`${still.width * density}:${still.height * density}`),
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
      { cwd, stdio: "inherit" },
    );
  }
}
