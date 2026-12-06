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
 * (2×), in light and dark.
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
  /** Add in one motion: "Call the dentist friday" in This week's composer. */
  add: {
    name: "add",
    source: "web-landing-add",
    crop: web(240, 110, 840, 560),
    width: 672,
    height: 448,
  },
  /** The same, on iPhone, for the phone layout. */
  addPhone: {
    name: "add-phone",
    source: "ios-iphone-composer",
    width: 330,
    height: 717,
  },
  /** Done means gone: the todo has left, and the Undo toast shows. */
  done: {
    name: "done",
    source: "web-landing-done",
    crop: web(240, 110, 840, 790),
    width: 672,
    height: 632,
  },
  /** The open todo: Plan Lisbon trip's sheet. */
  detail: {
    name: "detail",
    source: "web-landing-detail",
    crop: web(600, 60, 840, 840),
    width: 672,
    height: 672,
  },
  /** The same, on iPhone, for the phone layout. */
  detailPhone: {
    name: "detail-phone",
    source: "ios-iphone-detail",
    width: 330,
    height: 717,
  },
  /** Lists that stay put: Groceries' column, beside someday. */
  lists: {
    name: "lists",
    source: "web-landing-lists",
    crop: web(600, 70, 840, 560),
    width: 672,
    height: 448,
  },
  /** Keyboard first: a row selected from the keyboard. */
  keyboard: {
    name: "keyboard",
    source: "web-landing-keyboard",
    crop: web(0, 70, 840, 560),
    width: 672,
    height: 448,
  },
  /** Everywhere you are: the menu bar popover, on the drawn desktop. */
  macToday: {
    name: "mac-today",
    source: "mac-landing-today",
    width: 480,
    height: 540,
  },
  /** Everywhere you are: quick add, beside it. */
  macQuickAdd: {
    name: "mac-quickadd",
    source: "mac-landing-quickadd",
    width: 480,
    height: 540,
  },
} satisfies Record<string, LandingStill>;

export type LandingStillKey = keyof typeof LANDING_STILLS;

/** The drawn desktop the Mac windows sit on, in pixels (2×). */
export const LANDING_MAC_DESKTOP = { width: 960, height: 1080 };

/** `/images/landing/<name>-<mode>.webp`, or its `@2x`. */
export function landingStillPath(
  still: LandingStill,
  mode: LandingMode,
  density: 1 | 2,
): string {
  return `/images/landing/${still.name}-${mode}${density === 2 ? "@2x" : ""}.webp`;
}
