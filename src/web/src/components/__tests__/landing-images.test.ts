// @vitest-environment node
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  LANDING_MODES,
  LANDING_STILLS,
  type LandingStill,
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

  // The first screen at 2×: the hero's board and iPhone, in the visitor's
  // theme (the other theme's are lazy and hidden). 600KB with the page;
  // the stills get 450KB of it.
  it("keeps the first screen's stills under 450KB in each theme", () => {
    for (const mode of LANDING_MODES) {
      const bytes =
        statSync(file(LANDING_STILLS.board, mode, 2)).size +
        statSync(file(LANDING_STILLS.phone, mode, 2)).size;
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
