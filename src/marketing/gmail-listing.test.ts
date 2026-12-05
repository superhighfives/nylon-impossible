/**
 * gmail-listing.ts: the committed listing assets are exactly the sizes the
 * Workspace Marketplace asks for, read from each PNG's IHDR header, so a
 * wrong size fails here rather than in Google's review.
 */

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ASSETS, generate, LISTING_DIR } from "./gmail-listing";

/** Width and height from a PNG's IHDR chunk, which always comes first. */
function pngSize(path: string): { width: number; height: number } {
  const bytes = readFileSync(path);
  assert.deepEqual(
    [...bytes.subarray(0, 8)],
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    `${path} isn't a PNG`,
  );
  assert.equal(bytes.toString("ascii", 12, 16), "IHDR");
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

test("the committed icons and banner are the Marketplace's sizes", () => {
  assert.deepEqual(
    ASSETS.map((a) => a.file),
    [
      "icon-32.png",
      "icon-48.png",
      "icon-96.png",
      "icon-128.png",
      "banner-220x140.png",
    ],
  );
  for (const { file, width, height } of ASSETS) {
    assert.deepEqual(pngSize(join(LISTING_DIR, file)), { width, height }, file);
  }
});

test("regenerating writes the same sizes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gmail-listing-"));
  try {
    await generate(dir);
    for (const { file, width, height } of ASSETS) {
      assert.deepEqual(pngSize(join(dir, file)), { width, height }, file);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
