/**
 * The landing page's stills (#968): which capture each is cut from, and the
 * size the page lays it out at. The web's LandingPage reads `width` and
 * `height` for each `<img>`; the marketing pipeline (writeLandingImages in
 * src/marketing/generate.ts) reads the rest to write the files. Sharing one
 * table keeps the two from drifting: a still is always exported at twice the
 * largest width the page shows it at.
 *
 * Every still is written to `src/web/public/images/landing/` as
 * `<name>-<mode>.webp` (1×, `width`×`height`) and `<name>-<mode>@2x.webp`
 * (2×), in light and dark. A clip's still keeps both sides even, as H.264
 * needs, and its crop scales to it evenly (800 CSS px to 672).
 */

export type LandingMode = "light" | "dark";
export const LANDING_MODES: LandingMode[] = ["light", "dark"];

export interface LandingCrop {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface LandingStill {
  /** The file name's stem. */
  name: string;
  /**
   * The capture in src/marketing/source/, without `-<mode>.png`: the web
   * board (`web-desktop`), a landing state (`web-landing-<state>`), an
   * iPhone screen (`ios-iphone-<screen>`), or a Mac window on the drawn
   * desktop (`mac-landing-<window>`, composed by writeLandingImages).
   */
  source: string;
  /**
   * The board's window when it's captured, in CSS px (drawn at 2×), when
   * it isn't the `desktop` shot's 1440×900: a shorter one brings the toast
   * up to the rows, a narrower one fits the sidebar beside the columns.
   */
  viewport?: { width: number; height: number };
  /** The part of the capture to keep, in its pixels; all of it when absent. */
  crop?: LandingCrop;
  /**
   * The 1× file's size. `width` is also the widest the page ever lays the
   * still out, in CSS px: the page caps it there (`maxWidth`).
   */
  width: number;
  height: number;
}

/** Web captures are 1440×900 at 2× (manifest.json's `desktop` shot). */
const WEB_SCALE = 2;
const web = (left: number, top: number, width: number, height: number) => ({
  left: left * WEB_SCALE,
  top: top * WEB_SCALE,
  width: width * WEB_SCALE,
  height: height * WEB_SCALE,
});

/**
 * The iPhone captures (1320×2868) less 4 pixels off the bottom, under the
 * home indicator, for a still an iPhone clip plays over: H.264 needs even
 * sides, and 2868 / 4 is 717. 1320×2864 scales to 330×716 exactly.
 */
const IPHONE_CLIP_CROP = { left: 0, top: 0, width: 1320, height: 2864 };

export const LANDING_STILLS = {
  /** The hero and Everywhere you are: the whole wide board. */
  board: { name: "board", source: "web-desktop", width: 1152, height: 720 },
  /** The hero on a phone, over the board on wider screens, and Everywhere. */
  phone: {
    name: "phone",
    source: "ios-iphone-today",
    width: 330,
    height: 717,
  },
  /** Time is the structure: Today, This week and Someday, no sidebar. */
  columns: {
    name: "columns",
    source: "web-desktop",
    crop: web(240, 110, 1200, 450),
    width: 1088,
    height: 408,
  },
  /**
   * Add in one motion: "Call the dentist friday" in This week's composer.
   * Today and This week whole, from under the toolbar: a crop ends on a
   * column's edge, never through its text.
   */
  add: {
    name: "add",
    source: "web-landing-add",
    crop: web(240, 64, 800, 550),
    width: 672,
    height: 462,
  },
  /** The same, on iPhone, for the phone layout. */
  addPhone: {
    name: "add-phone",
    source: "ios-iphone-composer",
    crop: IPHONE_CLIP_CROP,
    width: 330,
    height: 716,
  },
  /**
   * Done means gone: the todo has left, and the Undo toast shows. A shorter
   * window keeps the toast, which sits at its foot, near the rows.
   */
  done: {
    name: "done",
    source: "web-landing-done",
    viewport: { width: 1440, height: 664 },
    crop: web(240, 64, 800, 600),
    width: 672,
    height: 504,
  },
  /** The open todo: Plan Lisbon trip's sheet, beside This week. */
  detail: {
    name: "detail",
    source: "web-landing-detail",
    crop: web(640, 50, 800, 850),
    width: 672,
    height: 714,
  },
  /** The same, on iPhone, for the phone layout. */
  detailPhone: {
    name: "detail-phone",
    source: "ios-iphone-detail",
    crop: IPHONE_CLIP_CROP,
    width: 330,
    height: 716,
  },
  /**
   * Lists that stay put: Groceries' column, beside someday. The whole
   * board, in a smaller window, so the sidebar the list is picked from is
   * in the picture with the column it brings in.
   */
  lists: {
    name: "lists",
    source: "web-landing-lists",
    viewport: { width: 1056, height: 660 },
    width: 672,
    height: 420,
  },
  /**
   * Keyboard first: a row selected from the keyboard. Today and This week,
   * where the open todo's sheet and the palette both land.
   */
  keyboard: {
    name: "keyboard",
    source: "web-landing-keyboard",
    crop: web(220, 64, 820, 615),
    width: 672,
    height: 504,
  },
  /** Everywhere you are: the menu bar popover, on the drawn desktop. */
  macToday: {
    name: "mac-today",
    source: "mac-landing-today",
    width: 480,
    height: 560,
  },
  /** Everywhere you are: quick add, beside it. */
  macQuickAdd: {
    name: "mac-quickadd",
    source: "mac-landing-quickadd",
    width: 480,
    height: 560,
  },
} satisfies Record<string, LandingStill>;

export type LandingStillKey = keyof typeof LANDING_STILLS;

/**
 * The drawn desktop the Mac windows sit on, in pixels (2×). Tall enough for
 * the Today popover with five rows, two of them on three lines: 1034 pixels
 * since #1050 put a gap between rows, under the menu bar and a margin
 * (`composeMacShot` refuses a panel that doesn't fit).
 */
export const LANDING_MAC_DESKTOP = { width: 960, height: 1120 };

/** `/images/landing/<name>-<mode>.webp`, or its `@2x`. */
export function landingStillPath(
  still: LandingStill,
  mode: LandingMode,
  density: 1 | 2,
): string {
  return `/images/landing/${still.name}-${mode}${density === 2 ? "@2x" : ""}.webp`;
}

/**
 * A key the Keyboard first clip presses, `at` seconds in. The page lights
 * the matching keycap from then until `at + LANDING_KEY_HOLD` (or the next
 * key), so the keycaps keep time with the clip. `command` is an id in the
 * web board's command list (src/web/src/components/wide/commands.ts).
 */
export interface LandingKeyPress {
  command: string;
  at: number;
}

/** How long a keycap stays lit after its key is pressed, in seconds. */
export const LANDING_KEY_HOLD = 0.6;

/**
 * A looping clip (#968, slice 2): recorded from the wide board by
 * src/marketing/landing-clips.ts, cut to the same region as its still, and
 * shown at the still's size, or from the iPhone app (`iphoneTest`). Every clip is `<name>-<mode>.mp4` (1×) and
 * `<name>-<mode>@2x.mp4` (2×), with a first-frame poster beside each,
 * `<name>-<mode>[@2x].webp`, in light and dark. The still stays the
 * picture under reduced motion and before the clip loads.
 */
export interface LandingClip {
  /** The file name's stem, `clip-<…>`, so it can't collide with a still. */
  name: string;
  /** The still it replaces while playing: its crop and size. */
  still: LandingStillKey;
  /** How long the loop runs, in seconds. */
  duration: number;
  /**
   * How the loop gets back to its first frame. "cut": the scene ends as it
   * began (Undo, back to Today), so the loop just restarts. "crossfade": it
   * ends changed (a todo added, a row selected), so over its last
   * LANDING_CLIP_CROSSFADE seconds the first frame fades in over the end. A
   * dip to the page's background read as the clip stopping and starting
   * again (#978).
   */
  loop: "cut" | "crossfade";
  /**
   * The hero's: when the todo it marks done leaves the board, in seconds.
   * The scene times its click to land then, and the iPhone beside the clip
   * (the `todaydone` capture) is to show it gone from then until the loop's
   * crossfade.
   */
  phoneDone?: number;
  /** Keyboard first's keys, in the order the clip presses them. */
  keys?: LandingKeyPress[];
  /**
   * An iPhone clip (#1081), for the phone layout: recorded from the DEBUG
   * app by this UI test (`Class/testMethod` in the UI-test target, see
   * src/marketing/ios-clips.ts) rather than from the wide board, at its
   * still's size. The page plays it below 640px in place of the wide clip.
   */
  iphoneTest?: string;
}

/** How long a "crossfade" loop blends its end into its first frame, in seconds. */
export const LANDING_CLIP_CROSSFADE = 0.6;

export const LANDING_CLIPS = {
  /** The hero: a todo added in this week, then one in today marked done. */
  hero: {
    name: "clip-hero",
    still: "board",
    duration: 10,
    loop: "crossfade",
    phoneDone: 6.1,
  },
  add: { name: "clip-add", still: "add", duration: 7, loop: "crossfade" },
  done: { name: "clip-done", still: "done", duration: 7, loop: "cut" },
  detail: {
    name: "clip-detail",
    still: "detail",
    duration: 9,
    loop: "crossfade",
  },
  lists: { name: "clip-lists", still: "lists", duration: 8, loop: "cut" },
  /** Add in one motion on a phone: "Call the dentist friday" typed and sent. */
  addPhone: {
    name: "clip-add-phone",
    still: "addPhone",
    duration: 16,
    loop: "crossfade",
    iphoneTest: "LandingClipsUITests/testAddingATodo",
  },
  /** The open todo on a phone: Plan Lisbon trip's sheet, a subtask ticked. */
  detailPhone: {
    name: "clip-detail-phone",
    still: "detailPhone",
    duration: 18,
    loop: "crossfade",
    iphoneTest: "LandingClipsUITests/testOpeningATodo",
  },
  keyboard: {
    name: "clip-keyboard",
    still: "keyboard",
    duration: 11,
    loop: "crossfade",
    // A beat between keys, so each one's effect lands before the next.
    keys: [
      { command: "next", at: 1.0 },
      { command: "next", at: 1.8 },
      { command: "open", at: 2.8 },
      { command: "back", at: 4.8 },
      { command: "done", at: 6.0 },
      { command: "palette", at: 7.6 },
      { command: "back", at: 9.6 },
    ],
  },
} satisfies Record<string, LandingClip>;

export type LandingClipKey = keyof typeof LANDING_CLIPS;

/** Every clip, widened to LandingClip so `iphoneTest` reads on each. */
const clips: Record<LandingClipKey, LandingClip> = LANDING_CLIPS;
const clipKeys = Object.keys(LANDING_CLIPS) as LandingClipKey[];

/** The clips recorded on the wide board, each with a scene in landing-clips.ts. */
export const WIDE_CLIP_KEYS = clipKeys.filter((key) => !clips[key].iphoneTest);

/** The iPhone clips, each recorded from its UI test. */
export const IPHONE_CLIP_KEYS = clipKeys.filter(
  (key) => !!clips[key].iphoneTest,
);

/** `/images/landing/<clip>-<mode>[@2x].mp4`, or its poster, `.webp`. */
export function landingClipPath(
  clip: LandingClip,
  mode: LandingMode,
  density: 1 | 2,
  kind: "video" | "poster" = "video",
): string {
  return `/images/landing/${clip.name}-${mode}${density === 2 ? "@2x" : ""}.${kind === "video" ? "mp4" : "webp"}`;
}

/** Which keypress, by index into `keys`, is lit at `time` seconds in. */
export function litKeyAt(
  keys: LandingKeyPress[],
  time: number,
): number | undefined {
  for (let i = keys.length - 1; i >= 0; i--) {
    if (time >= keys[i].at) {
      return time < keys[i].at + LANDING_KEY_HOLD ? i : undefined;
    }
  }
  return undefined;
}
