/**
 * The Mac App Store screenshots: a window the Mac mini captured (the menu bar
 * popover's panel, or the Settings window) on a flat desktop under a drawn
 * menu bar strip with Nylon's icon, at 2880×1800.
 *
 * Every colour and spacing step comes from src/shared/design/tokens.json.
 * The popover hangs under the icon as MenuBarController puts it
 * (`MacWindowPlacement`: centred under the icon, a 4pt gap below the menu
 * bar, kept 8pt in from the edges); Settings sits in the middle of the
 * desktop, where macOS opens it. The captured window is placed at its own
 * pixel size, never scaled, so it has to be a 2× capture already.
 */

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { withDropShadow } from "./shadow";

const WORKSPACE_ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../..",
);
/** The status item's template image, the app's own. */
const ICON_SVG = readFileSync(
  join(
    WORKSPACE_ROOT,
    "src/ios/Nylon Impossible/Nylon Impossible/Assets.xcassets/MenuBarIcon.imageset/menubar.svg",
  ),
  "utf8",
);
/** In points: the icon's own size, as the status item draws it. */
const ICON_SIZE = Number(/width="(\d+)"/.exec(ICON_SVG)?.[1]);

type Mode = "light" | "dark";

/** Where the window goes: under the menu bar icon, or centred on the desktop. */
export type MacPlace = "menubar" | "centre";

interface Tokens {
  color: Record<string, { light: string; dark: string }>;
  space: { scale: Record<string, number> };
  radius: Record<string, number>;
}

const tokens: Tokens = JSON.parse(
  readFileSync(join(WORKSPACE_ROOT, "src/shared/design/tokens.json"), "utf8"),
);
const space = (step: number): number => tokens.space.scale[String(step)];
const colour = (name: string, mode: Mode): string => tokens.color[name][mode];

/** The display scale App Store Connect's 2880×1800 is drawn at. */
export const MAC_SCALE = 2;

// In points. A Mac without a notch has a 24pt menu bar.
const MENU_BAR = space(6);
/** MacWindowPlacement.gap: between the menu bar and the popover. */
const GAP = space(1);
/** MacWindowPlacement.margin: how far in from the screen's edges it stays. */
const MARGIN = space(2);
/**
 * The icon's centre, in from the right edge: where a status item sits, with
 * room for the system's own to its right.
 */
const ICON_FROM_RIGHT = space(16) * 4;

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface MacShot {
  /** The flattened PNG (App Store Connect rejects an alpha channel). */
  image: Buffer;
  /** Where the captured window landed, in pixels, at its own size. */
  window: Rect;
  /** The drawn menu bar icon, in pixels. */
  icon: Rect;
  /** The menu bar strip's height, in pixels. */
  menuBar: number;
}

/**
 * A capture is only usable when it has `MAC_SCALE` pixels per point: a 1×
 * capture would have to be scaled up to fill the canvas. Throws otherwise.
 */
export function checkCaptureScale(
  pixelWidth: number,
  pointWidth: number,
): void {
  if (pixelWidth !== pointWidth * MAC_SCALE) {
    throw new Error(
      `the window was captured at ${(pixelWidth / pointWidth).toFixed(2)}×, not ${MAC_SCALE}× (${pixelWidth}px for ${pointWidth}pt); the Mac's display needs to be ${MAC_SCALE}×`,
    );
  }
}

/** The menu bar icon, as a template image is drawn: every shape in ink. */
function iconSvg(size: number, mode: Mode): Buffer {
  const ink = colour("ink", mode);
  const svg = ICON_SVG.replace(/\sstyle="[^"]*"/g, "")
    .replace(/fill="#[0-9A-Fa-f]{3,8}"/g, `fill="${ink}"`)
    .replace(/width="\d+"/, `width="${size}"`)
    .replace(/height="\d+"/, `height="${size}"`);
  return Buffer.from(svg);
}

/** The strip across the top, with the icon highlighted, as it is while its popover is open. */
function menuBarSvg(
  width: number,
  height: number,
  icon: Rect,
  mode: Mode,
): Buffer {
  const s = MAC_SCALE;
  const highlightW = icon.width + space(3) * s;
  const highlightH = height - space(1) * s;
  const highlightX = icon.left + icon.width / 2 - highlightW / 2;
  const highlightY = (height - highlightH) / 2;
  const radius = tokens.radius.chip * s;
  return Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <rect width="${width}" height="${height}" fill="${colour("surface", mode)}"/>
    <rect x="0" y="${height - s}" width="${width}" height="${s}" fill="${colour("hairline", mode)}"/>
    <rect x="${highlightX}" y="${highlightY}" width="${highlightW}" height="${highlightH}" rx="${radius}" ry="${radius}" fill="${colour("fill", mode)}"/>
  </svg>`);
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

/**
 * Put a captured window (`window`, a 2× PNG with its rounded corners clear)
 * on the desktop. Throws if it doesn't fit, rather than cropping it.
 */
export async function composeMacShot(
  window: Buffer,
  opts: {
    mode: Mode;
    place: MacPlace;
    size: { width: number; height: number };
  },
): Promise<MacShot> {
  const { mode, place, size } = opts;
  const s = MAC_SCALE;
  const meta = await sharp(window).metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  const menuBar = MENU_BAR * s;

  const iconSize = ICON_SIZE * s;
  const iconMidX = size.width - ICON_FROM_RIGHT * s;
  const icon: Rect = {
    left: Math.round(iconMidX - iconSize / 2),
    top: Math.round((menuBar - iconSize) / 2),
    width: iconSize,
    height: iconSize,
  };

  let left: number;
  let top: number;
  if (place === "menubar") {
    const margin = MARGIN * s;
    left = Math.round(
      Math.min(Math.max(iconMidX - w / 2, margin), size.width - w - margin),
    );
    top = menuBar + GAP * s;
    if (w > size.width - 2 * margin || top + h > size.height - margin) {
      throw new Error(`a ${w}×${h} panel doesn't fit under the menu bar`);
    }
  } else {
    left = Math.round((size.width - w) / 2);
    top = menuBar + Math.round((size.height - menuBar - h) / 2);
    if (w > size.width || h > size.height - menuBar) {
      throw new Error(`a ${w}×${h} window doesn't fit on the desktop`);
    }
  }

  const {
    image: shadowed,
    padLeft,
    padTop,
  } = await withDropShadow(await sharp(window).ensureAlpha().png().toBuffer());
  // The shadow's padding can reach past the canvas; keep what's on it.
  const shadowLeft = left - padLeft;
  const shadowTop = top - padTop;
  const shadowMeta = await sharp(shadowed).metadata();
  const crop = {
    left: Math.max(0, -shadowLeft),
    top: Math.max(0, -shadowTop),
  };
  const visible = await sharp(shadowed)
    .extract({
      left: crop.left,
      top: crop.top,
      width: Math.min(
        (shadowMeta.width ?? 0) - crop.left,
        size.width - Math.max(0, shadowLeft),
      ),
      height: Math.min(
        (shadowMeta.height ?? 0) - crop.top,
        size.height - Math.max(0, shadowTop),
      ),
    })
    .png()
    .toBuffer();

  const image = await sharp({
    create: {
      width: size.width,
      height: size.height,
      channels: 3,
      background: hexToRgb(colour("canvas", mode)),
    },
  })
    .composite([
      { input: menuBarSvg(size.width, menuBar, icon, mode), left: 0, top: 0 },
      { input: iconSvg(iconSize, mode), left: icon.left, top: icon.top },
      {
        input: visible,
        left: Math.max(0, shadowLeft),
        top: Math.max(0, shadowTop),
      },
    ])
    .removeAlpha()
    .png()
    .toBuffer();

  return { image, window: { left, top, width: w, height: h }, icon, menuBar };
}
