/**
 * The App Store's marketing images, composed from the raw captures in
 * `source/` (the files the Mac mini pushes to `marketing-ios`):
 *
 * - iPhone screenshots, 1320×2868: a headline over the screen.
 * - Mac screenshots, 2880×1800: a headline beside the window, cropped to it.
 * - The product page header, 3840×1646, and the search results asset,
 *   1920×1280: three iPhone screens under a headline.
 *
 * Colours come from src/shared/design/tokens.json, and all text is set in the
 * app's display face, Archivo, from the repo, so the images come out the same
 * on a Mac and on CI. The copy is the landing page's.
 *
 *   bun run --cwd src/marketing appstore [source-dir] [out-dir]
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { withDropShadow } from "./shadow";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const ARCHIVO = join(
  ROOT,
  "src/ios/Nylon Impossible/Nylon Impossible/Resources/Fonts/Archivo-Variable.ttf",
);

export type Mode = "light" | "dark";
const MODES: Mode[] = ["light", "dark"];

const tokens: { color: Record<string, { light: string; dark: string }> } =
  JSON.parse(readFileSync(join(ROOT, "src/shared/design/tokens.json"), "utf8"));
function colour(name: string, mode: Mode): string {
  return tokens.color[name][mode];
}

/** Light images sit on the brand yellow; dark ones on the app's dark canvas. */
function palette(mode: Mode): { bg: string; title: string; body: string } {
  return mode === "light"
    ? {
        bg: colour("brand", mode),
        title: colour("brandInk", mode),
        body: colour("brandInk", mode),
      }
    : {
        bg: colour("canvas", mode),
        title: colour("brand", mode),
        body: colour("inkMuted", mode),
      };
}

export interface Copy {
  title: string;
  body: string;
}

/**
 * Which shots there are, and in what order, is the capture's: manifest.json.
 * Only the words are here, keyed by the manifest's names.
 */
const manifest: {
  ios: { shots: { screen: string; landingOnly?: boolean }[] };
  mac: { shots: { name: string; place: "menubar" | "centre" }[] };
} = JSON.parse(readFileSync(join(HERE, "manifest.json"), "utf8"));
/** The iPhone shots in the App Store set: all but the landing page's own. */
const iphoneStoreShots = manifest.ios.shots.filter((s) => !s.landingOnly);

export const IPHONE_COPY: Record<string, Copy> = {
  today: {
    title: "Today",
    body: "What you're doing now.",
  },
  week: {
    title: "This week",
    body: "What's coming up.",
  },
  detail: {
    title: "All the details",
    body: "Notes, subtasks and links.",
  },
  composer: {
    title: "Add in one motion",
    body: "Type it, and it's due when you say.",
  },
  lists: {
    title: "Lists that stay put",
    body: "Your own lists never age.",
  },
};

// The Mac headlines sit in a column beside the window, two lines each,
// broken by hand so no line is left with a single word.
const MAC_COPY: Record<string, Copy> = {
  today: {
    title: "Today, in\nthe menu bar",
    body: "Your todos, one click away.",
  },
  quickadd: {
    title: "Add in\none motion",
    body: "Type it, press return, and it's in Today.",
  },
  settings: {
    title: "Synced as\nyou type",
    body: "Fine offline, and the same on the web, iPhone and Mac.",
  },
};

/** The manifest's shots that have no headline here, as "iphone/<screen>" or "mac/<name>". */
export function missingCopy(): string[] {
  return [
    ...iphoneStoreShots
      .filter((s) => !IPHONE_COPY[s.screen])
      .map((s) => `iphone/${s.screen}`),
    ...manifest.mac.shots
      .filter((s) => !MAC_COPY[s.name])
      .map((s) => `mac/${s.name}`),
  ];
}

function copyFor(table: Record<string, Copy>, name: string): Copy {
  const copy = table[name];
  if (!copy)
    throw new Error(`no App Store headline for "${name}" (appstore.ts)`);
  return copy;
}

// One horizon per line, as the landing page sets its headline. The search
// results asset, centred above its screens, keeps it on one line.
const BANNER: Copy = {
  title: "Today,\nthis week,\nsomeday.",
  body: "A todo list shaped by time.",
};

/** Pango markup: the copy is plain text, so its &, < and > are escaped. */
function escapeMarkup(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** One block of text as a transparent PNG, wrapped to `width` pixels. */
async function text(
  content: string,
  opts: {
    width: number;
    size: number;
    colour: string;
    display: boolean;
    align?: "left" | "centre";
  },
): Promise<Buffer> {
  const weight = opts.display ? 800 : 400;
  const markup = `<span foreground="${opts.colour}" font_weight="${weight}">${escapeMarkup(content)}</span>`;
  return sharp({
    text: {
      text: markup,
      font: `Archivo ${opts.size}`,
      fontfile: ARCHIVO,
      width: opts.width,
      align: opts.align === "left" ? "left" : "centre",
      dpi: 72,
      rgba: true,
      spacing: Math.round(opts.size * (opts.display ? 0.05 : 0.35)),
    },
  })
    .png()
    .toBuffer();
}

/** The screen with rounded corners, so it reads as a device without a bezel. */
async function rounded(
  buf: Buffer,
  width: number,
  radius: number,
): Promise<Buffer> {
  const resized = await sharp(buf).resize({ width }).png().toBuffer();
  const { height = 0 } = await sharp(resized).metadata();
  const mask = Buffer.from(
    `<svg width="${width}" height="${height}"><rect width="${width}" height="${height}" rx="${radius}" ry="${radius}"/></svg>`,
  );
  return sharp(resized)
    .ensureAlpha()
    .composite([{ input: mask, blend: "dest-in" }])
    .png()
    .toBuffer();
}

async function size(buf: Buffer): Promise<{ width: number; height: number }> {
  const m = await sharp(buf).metadata();
  return { width: m.width ?? 0, height: m.height ?? 0 };
}

/** A headline and its body, stacked, as one image. */
async function headline(
  copy: Copy,
  mode: Mode,
  width: number,
  titleSize: number,
  align: "left" | "centre" = "centre",
  gapScale = 0.3,
): Promise<Buffer> {
  const p = palette(mode);
  const title = await text(copy.title, {
    width,
    size: titleSize,
    colour: p.title,
    display: true,
    align,
  });
  const body = await text(copy.body, {
    width,
    size: Math.round(titleSize * 0.42),
    colour: p.body,
    display: false,
    align,
  });
  // The rendered title is only as tall as its letters, so a title with a
  // descender ("Today") would push its body lower than one without
  // ("Add in one motion"). Measure the lines with "Ag" instead.
  const reference = await text(
    copy.title
      .split("\n")
      .map(() => "Ag")
      .join("\n"),
    { width, size: titleSize, colour: p.title, display: true, align },
  );
  const t = await size(title);
  const titleHeight = Math.max(t.height, (await size(reference)).height);
  const b = await size(body);
  const gap = Math.round(titleSize * gapScale);
  const w = Math.max(t.width, b.width);
  const x = (inner: number): number =>
    align === "left" ? 0 : Math.round((w - inner) / 2);
  return sharp({
    create: {
      width: w,
      height: titleHeight + gap + b.height,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([
      { input: title, left: x(t.width), top: 0 },
      { input: body, left: x(b.width), top: titleHeight + gap },
    ])
    .png()
    .toBuffer();
}

async function canvas(
  width: number,
  height: number,
  mode: Mode,
  layers: sharp.OverlayOptions[],
  out: string,
): Promise<void> {
  // Twice as tall, then cropped: a screen may run off the bottom edge, and
  // sharp refuses a layer that doesn't fit its canvas.
  const tall = await sharp({
    create: {
      width,
      height: height * 2,
      channels: 4,
      background: palette(mode).bg,
    },
  })
    .composite(layers)
    .png()
    .toBuffer();
  await sharp(tall)
    .extract({ left: 0, top: 0, width, height })
    .flatten({ background: palette(mode).bg })
    .png()
    .toFile(out);
}

/**
 * The Dynamic Island, in the 1320×2868 capture's pixels: 125×37pt at 3×,
 * centred, as the composer capture shows it. The simulator draws it on some
 * captures and not others, so it's drawn on every screen to keep the set alike.
 */
const ISLAND = { left: 472, top: 42, width: 376, height: 110 };

async function withIsland(raw: string): Promise<Buffer> {
  const { width, height } = await size(readFileSync(raw));
  const island = Buffer.from(
    `<svg width="${width}" height="${height}"><rect x="${ISLAND.left}" y="${ISLAND.top}" width="${ISLAND.width}" height="${ISLAND.height}" rx="${ISLAND.height / 2}" fill="#000"/></svg>`,
  );
  return sharp(raw)
    .composite([{ input: island }])
    .png()
    .toBuffer();
}

/** An iPhone screen, rounded and shadowed, `width` wide. */
async function phone(
  raw: string,
  width: number,
  mode: Mode,
): Promise<{ image: Buffer; padLeft: number; padTop: number }> {
  const radius = Math.round(width * 0.125);
  const screen = await rounded(await withIsland(raw), width, radius);
  const { height } = await size(screen);
  // The hairline keeps a dark screen's edge visible on the dark canvas.
  const edge = Buffer.from(
    `<svg width="${width}" height="${height}"><rect x="1.5" y="1.5" width="${width - 3}" height="${height - 3}" rx="${radius}" ry="${radius}" fill="none" stroke="${colour("hairline", mode)}" stroke-width="3"/></svg>`,
  );
  const framed = await sharp(screen)
    .composite([{ input: edge }])
    .png()
    .toBuffer();
  return withDropShadow(framed);
}

/** The iPhone headline: one line of title and one of body, 1100px wide at most. */
export async function iphoneHeadline(copy: Copy, mode: Mode): Promise<Buffer> {
  return headline(copy, mode, 1100, 116);
}

/**
 * The height of a headline whose title and body each take one line. Every
 * iPhone shot keeps to it, so the screens sit at the same height across the set.
 */
export async function oneLineHeight(): Promise<number> {
  const { height } = await size(
    await iphoneHeadline({ title: "Ag", body: "Ag" }, "light"),
  );
  return height;
}

/**
 * Whether a headline of this height has wrapped. Ascenders and apostrophes
 * rise a few pixels past "Ag", and by different amounts in different fonts,
 * so allow half a body line: a wrap adds at least a whole one.
 */
export function wraps(height: number, lineHeight: number): boolean {
  return height > lineHeight + Math.round((116 * 0.42) / 2);
}

async function iphoneShots(rawDir: string, outDir: string): Promise<void> {
  const W = 1320;
  const H = 2868;
  const lineHeight = await oneLineHeight();
  for (const mode of MODES) {
    for (const [i, { screen }] of iphoneStoreShots.entries()) {
      const copy = copyFor(IPHONE_COPY, screen);
      const head = await iphoneHeadline(copy, mode);
      const hs = await size(head);
      if (wraps(hs.height, lineHeight)) {
        throw new Error(
          `the iPhone headline for "${screen}" runs past one line`,
        );
      }
      const device = await phone(
        join(rawDir, `ios-iphone-${screen}-${mode}.png`),
        1040,
        mode,
      );
      const top = 200 + lineHeight + 110;
      await canvas(
        W,
        H,
        mode,
        [
          { input: head, left: Math.round((W - hs.width) / 2), top: 200 },
          {
            input: device.image,
            left: Math.round((W - 1040) / 2) - device.padLeft,
            top: top - device.padTop,
          },
        ],
        join(
          outDir,
          "iphone-6.9",
          `${String(i + 1).padStart(2, "0")}-${screen}-${mode}.png`,
        ),
      );
    }
  }
}

/**
 * The menu bar panel without the window's own background, which shows as a
 * lighter 16pt strip above and below the content in dark mode.
 */
const PANEL_INSET = 32;
async function panel(raw: string): Promise<Buffer> {
  const { width, height } = await size(readFileSync(raw));
  const cropped = await sharp(raw)
    .extract({
      left: 0,
      top: PANEL_INSET,
      width,
      height: height - PANEL_INSET * 2,
    })
    .png()
    .toBuffer();
  return rounded(cropped, width, 40);
}

async function macShots(rawDir: string, outDir: string): Promise<void> {
  const W = 2880;
  const H = 1800;
  for (const mode of MODES) {
    for (const [i, { name: shot, place }] of manifest.mac.shots.entries()) {
      const copy = copyFor(MAC_COPY, shot);
      const raw = join(rawDir, "mac", `${shot}-${mode}.png`);
      // Settings is a plain window; the menu bar panel loses its strips.
      const window = place === "centre" ? readFileSync(raw) : await panel(raw);
      const ws = await size(window);
      // As large as 45% of the width allows, without passing 1.5× the 2×
      // capture, so the text column keeps its room.
      const scale = Math.min(1.5, (H - 320) / ws.height, (W * 0.45) / ws.width);
      const scaled = await sharp(window)
        .resize({ width: Math.round(ws.width * scale) })
        .png()
        .toBuffer();
      const s = await size(scaled);
      const shadowed = await withDropShadow(scaled);
      const right = W - 200 - s.width;
      // The text column stops a gutter short of the window.
      const textLeft = 220;
      const gutter = 160;
      const head = await headline(
        copy,
        mode,
        Math.min(1200, right - textLeft - gutter),
        150,
        "left",
        0.55,
      );
      const hs = await size(head);
      await canvas(
        W,
        H,
        mode,
        [
          { input: head, left: textLeft, top: Math.round((H - hs.height) / 2) },
          {
            input: shadowed.image,
            left: right - shadowed.padLeft,
            top: Math.round((H - s.height) / 2) - shadowed.padTop,
          },
        ],
        join(
          outDir,
          "mac",
          `${String(i + 1).padStart(2, "0")}-${shot}-${mode}.png`,
        ),
      );
    }
  }
}

/** Three screens in a row under the headline, cropped at the bottom edge. */
async function banner(
  rawDir: string,
  out: string,
  W: number,
  H: number,
  mode: Mode,
  titleSize: number,
  phoneWidth: number,
  layout: "beside" | "above",
): Promise<void> {
  const screens = ["week", "today", "lists"];
  const devices = await Promise.all(
    screens.map((s) =>
      phone(join(rawDir, `ios-iphone-${s}-${mode}.png`), phoneWidth, mode),
    ),
  );
  const gap = Math.round(phoneWidth * 0.12);
  const rowWidth = phoneWidth * 3 + gap * 2;
  const head = await headline(
    layout === "beside"
      ? BANNER
      : { ...BANNER, title: BANNER.title.replaceAll("\n", " ") },
    mode,
    layout === "beside" ? Math.round(W * 0.38) : W - 200,
    titleSize,
    layout === "beside" ? "left" : "centre",
  );
  const hs = await size(head);
  const layers: sharp.OverlayOptions[] = [];
  let rowLeft: number;
  let rowTop: number;
  if (layout === "beside") {
    layers.push({
      input: head,
      left: Math.round(W * 0.07),
      top: Math.round((H - hs.height) / 2),
    });
    rowLeft = W - rowWidth - Math.round(W * 0.06);
    rowTop = Math.round(H * 0.14);
  } else {
    layers.push({
      input: head,
      left: Math.round((W - hs.width) / 2),
      top: Math.round(H * 0.08),
    });
    rowLeft = Math.round((W - rowWidth) / 2);
    rowTop = Math.round(H * 0.08) + hs.height + Math.round(H * 0.06);
  }
  devices.forEach((d, i) => {
    const lift = i === 1 ? -Math.round(phoneWidth * 0.1) : 0;
    layers.push({
      input: d.image,
      left: rowLeft + i * (phoneWidth + gap) - d.padLeft,
      top: rowTop + lift - d.padTop,
    });
  });
  await canvas(W, H, mode, layers, out);
}

/**
 * Every image, into `outDir`. They're written beside it first and moved in
 * only once all of them are done, so a missing capture leaves no partial set
 * that looks complete.
 */
export async function compose(rawDir: string, outDir: string): Promise<void> {
  const work = `${outDir}.partial`;
  rmSync(work, { recursive: true, force: true });
  for (const d of ["iphone-6.9", "mac", "header", "search"])
    mkdirSync(join(work, d), { recursive: true });
  try {
    await iphoneShots(rawDir, work);
    await macShots(rawDir, work);
    for (const mode of MODES) {
      await banner(
        rawDir,
        join(work, "header", `header-${mode}.png`),
        3840,
        1646,
        mode,
        150,
        640,
        "beside",
      );
      await banner(
        rawDir,
        join(work, "search", `search-${mode}.png`),
        1920,
        1280,
        mode,
        84,
        420,
        "above",
      );
    }
  } catch (error) {
    rmSync(work, { recursive: true, force: true });
    throw error;
  }
  if (existsSync(outDir)) rmSync(outDir, { recursive: true });
  renameSync(work, outDir);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const rawDir = resolve(process.argv[2] ?? join(HERE, "source"));
  const outDir = resolve(process.argv[3] ?? join(HERE, "output/appstore"));
  await compose(rawDir, outDir);
  console.log(`App Store images in ${outDir}`);
}
