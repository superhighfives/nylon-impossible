// @vitest-environment node
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  LANDING_CLIPS,
  LANDING_MODES,
  LANDING_STILLS,
  type LandingClip,
  type LandingStill,
  landingClipPath,
  landingStillPath,
} from "@nylon-impossible/shared/landing-media";
import { describe, expect, it } from "vitest";

/**
 * The committed landing stills (#968), against the sizes LandingPage gives
 * their `<img>`s (src/shared/src/landing-media.ts). A mismatch means the
 * images were refreshed from a different layout, or the layout changed
 * without them: either way the page would shift as they load, or blur.
 */

const PUBLIC = join(import.meta.dirname, "../../../public");

function file(still: LandingStill, mode: string, density: 1 | 2): string {
  return join(
    PUBLIC,
    landingStillPath(still, mode as "light" | "dark", density),
  );
}

/** A WebP's pixel size, from its first chunk (VP8, VP8L or VP8X). */
function webpSize(path: string): { width: number; height: number } {
  const b = readFileSync(path);
  if (
    b.toString("ascii", 0, 4) !== "RIFF" ||
    b.toString("ascii", 8, 12) !== "WEBP"
  ) {
    throw new Error(`${path} isn't a WebP`);
  }
  const chunk = b.toString("ascii", 12, 16);
  if (chunk === "VP8X") {
    return {
      width: 1 + b.readUIntLE(24, 3),
      height: 1 + b.readUIntLE(27, 3),
    };
  }
  if (chunk === "VP8 ") {
    return {
      width: b.readUInt16LE(26) & 0x3fff,
      height: b.readUInt16LE(28) & 0x3fff,
    };
  }
  if (chunk === "VP8L") {
    const bits = b.readUInt32LE(21);
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
  }
  throw new Error(`${path} has an unknown WebP chunk ${chunk}`);
}

const stills = Object.values(LANDING_STILLS) as LandingStill[];
const clips = Object.values(LANDING_CLIPS) as LandingClip[];

function clipFile(
  clip: LandingClip,
  mode: string,
  density: 1 | 2,
  kind: "video" | "poster",
): string {
  return join(
    PUBLIC,
    landingClipPath(clip, mode as "light" | "dark", density, kind),
  );
}

/** An MP4's display size, from its video track's `tkhd` box. */
function mp4Size(path: string): { width: number; height: number } {
  const b = readFileSync(path);
  for (let i = b.indexOf("tkhd"); i !== -1; i = b.indexOf("tkhd", i + 1)) {
    const version = b[i + 4];
    // After the box's flags: times, track id and duration, then 52 bytes.
    const base = i + 8 + (version === 1 ? 32 : 20) + 52;
    const width = b.readUInt32BE(base) / 65536;
    const height = b.readUInt32BE(base + 4) / 65536;
    if (width && height) return { width, height };
  }
  throw new Error(`${path} has no video track`);
}

/** Whether an MP4 is H.264 (an `avc1` sample entry), which plays everywhere. */
function isH264(path: string): boolean {
  return readFileSync(path).includes("avc1");
}

describe("landing stills", () => {
  for (const still of stills) {
    for (const mode of LANDING_MODES) {
      it(`${still.name}-${mode} is ${still.width}×${still.height}, and twice that at 2×`, () => {
        expect(webpSize(file(still, mode, 1))).toEqual({
          width: still.width,
          height: still.height,
        });
        expect(webpSize(file(still, mode, 2))).toEqual({
          width: still.width * 2,
          height: still.height * 2,
        });
      });
    }
  }

  it("draws the board at least 2304px wide at 2×, for a 1152px figure", () => {
    for (const mode of LANDING_MODES) {
      expect(
        webpSize(file(LANDING_STILLS.board, mode, 2)).width,
      ).toBeGreaterThanOrEqual(2304);
    }
  });

  // The first screen at 2×: the hero's board and iPhone, and the hero
  // clip's poster, in the visitor's theme (the other theme's are lazy and
  // hidden). 600KB with the page; the pictures get 450KB of it. The clip
  // itself loads after, and has its own cap.
  it("keeps the first screen's pictures under 450KB in each theme", () => {
    for (const mode of LANDING_MODES) {
      const bytes =
        statSync(file(LANDING_STILLS.board, mode, 2)).size +
        statSync(file(LANDING_STILLS.phone, mode, 2)).size +
        statSync(clipFile(LANDING_CLIPS.hero, mode, 2, "poster")).size;
      expect(bytes, mode).toBeLessThan(450 * 1024);
    }
  });

  it("keeps every still under 1.5MB", () => {
    for (const still of stills) {
      for (const mode of LANDING_MODES) {
        for (const density of [1, 2] as const) {
          expect(statSync(file(still, mode, density)).size).toBeLessThan(
            1.5 * 1024 * 1024,
          );
        }
      }
    }
  });
});

/**
 * The committed clips (#968, slice 2): each the size of the still it plays
 * over, so the page doesn't shift when one loads (the `<video>` gets the
 * still's `width`/`height`), H.264, and light enough to load as it nears.
 */
describe("landing clips", () => {
  for (const clip of clips) {
    const still = LANDING_STILLS[clip.still];
    for (const mode of LANDING_MODES) {
      it(`${clip.name}-${mode} and its poster are ${still.width}×${still.height}, and twice that at 2×`, async () => {
        for (const density of [1, 2] as const) {
          const size = {
            width: still.width * density,
            height: still.height * density,
          };
          const video = clipFile(clip, mode, density, "video");
          expect(mp4Size(video), video).toEqual(size);
          expect(isH264(video), video).toBe(true);
          expect(webpSize(clipFile(clip, mode, density, "poster"))).toEqual(
            size,
          );
        }
      });
    }
  }

  it("keeps every clip under 1.5MB", () => {
    for (const clip of clips) {
      for (const mode of LANDING_MODES) {
        for (const density of [1, 2] as const) {
          const path = clipFile(clip, mode, density, "video");
          expect(statSync(path).size, path).toBeLessThan(1.5 * 1024 * 1024);
        }
      }
    }
  });
});
