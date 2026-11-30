/**
 * appstore.ts: its headlines cover every shot the capture takes, and a
 * missing capture leaves no images behind.
 */

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import {
  compose,
  IPHONE_COPY,
  iphoneHeadline,
  missingCopy,
  oneLineHeight,
  wraps,
} from "./appstore";

test("every iPhone and Mac shot in manifest.json has a headline", () => {
  assert.deepEqual(missingCopy(), []);
});

test("a missing capture fails and leaves no partial set", async () => {
  const dir = mkdtempSync(join(tmpdir(), "appstore-"));
  try {
    const out = join(dir, "out");
    await assert.rejects(compose(join(dir, "no-captures"), out));
    assert.equal(existsSync(out), false);
    assert.equal(existsSync(`${out}.partial`), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("every iPhone headline keeps its title and its line to one line each", async () => {
  const lineHeight = await oneLineHeight();
  for (const [screen, copy] of Object.entries(IPHONE_COPY)) {
    const { height } = await sharp(
      await iphoneHeadline(copy, "light"),
    ).metadata();
    assert.equal(wraps(height ?? 0, lineHeight), false, `"${screen}" wraps`);
  }
  // The check still catches a real wrap.
  const long = await sharp(
    await iphoneHeadline(
      {
        title: "Today",
        body: "A line long enough that it can't fit on one line at this size.",
      },
      "light",
    ),
  ).metadata();
  assert.equal(wraps(long.height ?? 0, lineHeight), true);
});
