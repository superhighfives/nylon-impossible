/**
 * Renders the Gmail add-on's Workspace Marketplace listing assets (#924) into
 * src/gmail-addon/listing/: the Nylon mark on white as 32, 48, 96 and 128 px
 * icons, and the 220×140 card banner, the mark in `brandInk` on `brand` yellow
 * with no text (PRINCIPLES.md, Settled "Brand accent").
 *
 * The mark is src/web/public/favicon.svg; colours come from
 * src/shared/design/tokens.json. Run with `bun run --cwd src/marketing
 * gmail-listing`, and commit what it writes: the owner uploads these files to
 * the Marketplace SDK (src/gmail-addon/README.md, "Publishing to the
 * Marketplace").
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
export const LISTING_DIR = join(ROOT, "src/gmail-addon/listing");

/** Every file this writes, with its exact size in pixels. */
export const ASSETS = [
  { file: "icon-32.png", width: 32, height: 32 },
  { file: "icon-48.png", width: 48, height: 48 },
  { file: "icon-96.png", width: 96, height: 96 },
  { file: "icon-128.png", width: 128, height: 128 },
  { file: "banner-220x140.png", width: 220, height: 140 },
] as const;

const tokens: { color: Record<string, { light: string }> } = JSON.parse(
  readFileSync(join(ROOT, "src/shared/design/tokens.json"), "utf8"),
);
const colour = (name: string) => tokens.color[name].light;

/** The favicon's mark, its two inks swapped for `ink` (and `ink` at half). */
function mark(ink: string): Buffer {
  const svg = readFileSync(join(ROOT, "src/web/public/favicon.svg"), "utf8");
  const recoloured = svg
    .replace(/\.a\s*\{\s*fill:[^;]+;\s*\}/, `.a { fill: ${ink}; }`)
    .replace(
      /\.b\s*\{\s*fill:[^;]+;\s*\}/,
      `.b { fill: ${ink}; fill-opacity: 0.5; }`,
    );
  if (recoloured === svg) throw new Error("favicon.svg's inks have moved");
  return Buffer.from(recoloured);
}

/** The mark, `size` px square, centred on a `width`×`height` fill. */
async function render(
  width: number,
  height: number,
  size: number,
  background: string,
  ink: string,
): Promise<Buffer> {
  const glyph = await sharp(mark(ink), { density: 72 * (size / 1024) * 4 })
    .resize(size, size)
    .png()
    .toBuffer();
  return sharp({
    create: { width, height, channels: 4, background },
  })
    .composite([
      {
        input: glyph,
        left: Math.round((width - size) / 2),
        top: Math.round((height - size) / 2),
      },
    ])
    .png()
    .toBuffer();
}

export async function generate(outDir = LISTING_DIR): Promise<string[]> {
  mkdirSync(outDir, { recursive: true });
  const written: string[] = [];
  for (const { file, width, height } of ASSETS) {
    const isBanner = file.startsWith("banner");
    const png = isBanner
      ? // The favicon's own margin leaves the mark about half the banner's height.
        await render(
          width,
          height,
          Math.round(height * 0.8),
          colour("brand"),
          colour("brandInk"),
        )
      : // The favicon fills the square; its own margin frames the mark.
        await render(width, height, width, colour("canvas"), colour("ink"));
    const path = join(outDir, file);
    writeFileSync(path, png);
    written.push(path);
  }
  return written;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  for (const path of await generate()) console.log(`wrote ${path}`);
}
