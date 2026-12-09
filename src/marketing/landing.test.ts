/**
 * The landing page's stills (#968): each 2× file is twice the widest the page
 * lays it out, and is cut from at least that many pixels of its capture, so
 * nothing on a 2× screen is upscaled. And the writer does what the plan says,
 * on fixture captures.
 *
 *   bun run marketing:test
 */

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  LANDING_MAC_DESKTOP,
  LANDING_STILLS,
} from "@nylon-impossible/shared/landing-media";
import sharp from "sharp";
import { landingFiles, sourceSize, writeLandingImages } from "./landing";

test("every 2× still is at least twice the width the page lays it out at", () => {
  for (const f of landingFiles().filter((f) => f.density === 2)) {
    // `still.width` is the page's cap: LandingPage sets it as maxWidth.
    assert.ok(
      f.width >= 2 * f.still.width,
      `${f.file} is ${f.width}px for ${f.still.width} CSS px`,
    );
  }
  // The board: max-w-6xl, 1152 CSS px.
  assert.ok(LANDING_STILLS.board.width >= 1152);
  const board = landingFiles().find((f) => f.file === "board-light@2x.webp");
  assert.ok(board && board.width >= 2304);
});

test("no still is scaled up from its capture", () => {
  for (const f of landingFiles()) {
    assert.ok(
      f.crop.width >= f.width,
      `${f.file}: ${f.width}px from ${f.crop.width}px of ${f.still.source}`,
    );
    // Close to the crop's own shape, so nothing is squashed.
    const drift = Math.abs(f.width / f.height - f.crop.width / f.crop.height);
    assert.ok(drift < 0.01, `${f.file} changes the crop's shape by ${drift}`);
  }
});

test("every crop fits inside its capture", () => {
  for (const f of landingFiles()) {
    // A still with its own window is captured at that size.
    const size = sourceSize(f.still);
    assert.ok(f.crop.left >= 0 && f.crop.top >= 0);
    assert.ok(f.crop.left + f.crop.width <= size.width, f.file);
    assert.ok(f.crop.top + f.crop.height <= size.height, f.file);
  }
});

test("writes each still at its 1× and 2× size, in both modes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "landing-"));
  try {
    const source = join(dir, "source");
    const out = join(dir, "out");
    mkdirSync(join(source, "mac"), { recursive: true });
    const solid = (width: number, height: number) =>
      sharp({
        create: { width, height, channels: 4, background: "#808080" },
      })
        .png()
        .toBuffer();
    // One capture per source, at its still's size (web-desktop is shared).
    const sources = new Map(
      Object.values(LANDING_STILLS).map((s) => [s.source as string, s]),
    );
    for (const mode of ["light", "dark"]) {
      for (const [name, still] of sources) {
        if (name.startsWith("mac-landing-")) {
          await sharp(await solid(760, 938)).toFile(
            join(source, "mac", `${name.slice(12)}-${mode}.png`),
          );
        } else {
          const size = sourceSize(still);
          await sharp(await solid(size.width, size.height)).toFile(
            join(source, `${name}-${mode}.png`),
          );
        }
      }
    }
    await writeLandingImages(source, out);
    for (const f of landingFiles()) {
      const meta = await sharp(join(out, f.file)).metadata();
      assert.equal(meta.format, "webp", f.file);
      assert.equal(meta.width, f.width, f.file);
      assert.equal(meta.height, f.height, f.file);
    }
    assert.equal(LANDING_STILLS.macToday.width * 2, LANDING_MAC_DESKTOP.width);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
