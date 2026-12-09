/**
 * The landing page's stills (#968), cut from the captures in source/ and
 * written to output/landing/ at 1× and 2×, in light and dark. marketing.yml
 * uploads that folder as the `landing-images` artifact, and the foreman's
 * weekly `landing` routine copies it over src/web/public/images/landing/ in a
 * refresh PR (scripts/foreman/README.md, "Routines").
 *
 * What each still is, and the size the page shows it at, is
 * src/shared/src/landing-media.ts. The 2× file is twice the widest the page
 * lays it out, so a 2× screen never upscales one (#968's soft board was a
 * 1600px file shown at up to 1152 CSS px).
 */

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  LANDING_CLIPS,
  LANDING_MAC_DESKTOP,
  LANDING_MODES,
  LANDING_STILLS,
  type LandingClip,
  type LandingCrop,
  type LandingMode,
  type LandingStill,
} from "@nylon-impossible/shared/landing-media";
import sharp from "sharp";
import { composeMacShot } from "./mac-shots";

/** What each kind of capture measures, in pixels. */
export const SOURCE_SIZES: Record<string, { width: number; height: number }> = {
  // manifest.json: web.shots desktop, 1440×900 at 2×.
  web: { width: 2880, height: 1800 },
  // manifest.json: ios.devices.iphone.size.
  ios: { width: 1320, height: 2868 },
  // The drawn desktop the Mac windows are put on.
  mac: LANDING_MAC_DESKTOP,
};

/**
 * What a still's capture measures, in pixels: its own window at 2× when it
 * has one (landing-media.ts), or its kind's.
 */
export function sourceSize(still: LandingStill): {
  width: number;
  height: number;
} {
  if (still.viewport) {
    return {
      width: still.viewport.width * 2,
      height: still.viewport.height * 2,
    };
  }
  const kind = still.source.split("-")[0];
  const size = SOURCE_SIZES[kind];
  if (!size) throw new Error(`No known size for the capture ${still.source}`);
  return size;
}

export interface LandingFile {
  file: string;
  still: LandingStill;
  mode: LandingMode;
  density: 1 | 2;
  /** The region of the capture this file is cut from, in its pixels. */
  crop: LandingCrop;
  width: number;
  height: number;
}

/** Every file writeLandingImages writes, and what it's cut from. */
export function landingFiles(): LandingFile[] {
  return Object.values(LANDING_STILLS).flatMap((still: LandingStill) => {
    const { width, height } = sourceSize(still);
    const crop = still.crop ?? { left: 0, top: 0, width, height };
    return LANDING_MODES.flatMap((mode) =>
      ([1, 2] as const).map((density) => ({
        file: `${still.name}-${mode}${density === 2 ? "@2x" : ""}.webp`,
        still,
        mode,
        density,
        crop,
        width: still.width * density,
        height: still.height * density,
      })),
    );
  });
}

/** WebP quality: high enough that small text stays crisp. */
const QUALITY = 82;

/**
 * Write output/landing/. A still whose capture isn't in `sourceDir` is
 * skipped with a warning; the page keeps its committed one.
 */
export async function writeLandingImages(
  sourceDir: string,
  outDir: string,
): Promise<void> {
  mkdirSync(outDir, { recursive: true });
  const macDesktops = new Map<string, Buffer>();
  for (const f of landingFiles()) {
    const { source } = f.still;
    let input: Buffer;
    if (source.startsWith("mac-landing-")) {
      const window = join(
        sourceDir,
        "mac",
        `${source.slice("mac-landing-".length)}-${f.mode}.png`,
      );
      if (!existsSync(window)) {
        console.log(`::warning title=No landing image::${window} is missing`);
        continue;
      }
      const key = `${source}-${f.mode}`;
      let desktop = macDesktops.get(key);
      if (!desktop) {
        desktop = (
          await composeMacShot(readFileSync(window), {
            mode: f.mode,
            place: "menubar",
            size: LANDING_MAC_DESKTOP,
          })
        ).image;
        macDesktops.set(key, desktop);
      }
      input = desktop;
    } else {
      const path = join(sourceDir, `${source}-${f.mode}.png`);
      if (!existsSync(path)) {
        console.log(`::warning title=No landing image::${path} is missing`);
        continue;
      }
      input = readFileSync(path);
    }
    const image = await sharp(input)
      .extract(f.crop)
      .resize(f.width, f.height, { fit: "cover" })
      .webp({ quality: QUALITY })
      .toBuffer();
    writeFileSync(join(outDir, f.file), image);
    console.log(`  → ${f.file}`);
  }
}

export interface LandingClipFile {
  file: string;
  clip: LandingClip;
  mode: LandingMode;
  density: 1 | 2;
  kind: "video" | "poster";
  width: number;
  height: number;
}

/**
 * Every file a clip has: the MP4 and its first-frame poster, at 1× and 2×,
 * in light and dark, each the size of the still it stands in for.
 */
export function landingClipFiles(): LandingClipFile[] {
  return Object.values(LANDING_CLIPS).flatMap((clip: LandingClip) => {
    const still = LANDING_STILLS[clip.still];
    return LANDING_MODES.flatMap((mode) =>
      ([1, 2] as const).flatMap((density) =>
        (["video", "poster"] as const).map((kind) => ({
          file: `${clip.name}-${mode}${density === 2 ? "@2x" : ""}.${kind === "video" ? "mp4" : "webp"}`,
          clip,
          mode,
          density,
          kind,
          width: still.width * density,
          height: still.height * density,
        })),
      ),
    );
  });
}

/**
 * Write each clip into `outDir`: its MP4s, copied from `clipsDir` (where
 * encodeClip put them), and its WebP posters, made from the first frame it
 * wrote beside them (`<clip>-<mode>-first.png`). A clip that wasn't recorded
 * is skipped with a warning; the page keeps its committed one.
 */
export async function writeLandingClips(
  clipsDir: string,
  outDir: string,
): Promise<void> {
  mkdirSync(outDir, { recursive: true });
  for (const f of landingClipFiles()) {
    const first = join(clipsDir, `${f.clip.name}-${f.mode}-first.png`);
    const video = join(clipsDir, f.file);
    if (!existsSync(first) || (f.kind === "video" && !existsSync(video))) {
      console.log(`::warning title=No landing clip::${f.file} wasn't recorded`);
      continue;
    }
    if (f.kind === "video") {
      copyFileSync(video, join(outDir, f.file));
    } else {
      const image = await sharp(readFileSync(first))
        .resize(f.width, f.height, { fit: "cover" })
        .webp({ quality: QUALITY })
        .toBuffer();
      writeFileSync(join(outDir, f.file), image);
    }
    console.log(`  → ${f.file}`);
  }
}
