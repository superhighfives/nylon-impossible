/**
 * The Mac App Store composite on fixture window images: the canvas size, the
 * panel's place under the menu bar icon at its own pixel size, Settings
 * centred, and the desktop's token colours. Capture needs the Mac app, so it
 * isn't here.
 *
 *   bun run marketing:test
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { checkCaptureScale, composeMacShot } from "./mac-shots";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(
  readFileSync(join(SCRIPT_DIR, "manifest.json"), "utf8"),
);
const tokens = JSON.parse(
  readFileSync(join(SCRIPT_DIR, "../shared/design/tokens.json"), "utf8"),
);
const SIZE = manifest.mac.size;
const RED = { r: 255, g: 0, b: 0 };

/** A solid window of `width`×`height` pixels, as screencapture would hand it over. */
function windowImage(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 4, background: { ...RED, alpha: 1 } },
  })
    .png()
    .toBuffer();
}

async function pixel(image: Buffer, x: number, y: number): Promise<string> {
  const { data } = await sharp(image)
    .extract({ left: x, top: y, width: 1, height: 1 })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return `#${[...data.subarray(0, 3)].map((v) => v.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

test("the manifest asks for App Store Connect's largest 16:10 Mac size, in six shots", () => {
  assert.deepEqual(SIZE, { width: 2880, height: 1800 });
  assert.deepEqual(
    manifest.mac.shots.map(
      (s: { name: string; screen: string; place: string }) => [
        s.name,
        s.screen,
        s.place,
      ],
    ),
    [
      ["today", "today", "menubar"],
      ["quickadd", "composer", "menubar"],
      ["settings", "settings", "centre"],
    ],
  );
});

test("the panel hangs under the icon, at the captured image's own pixel size", async () => {
  const shot = await composeMacShot(await windowImage(760, 1000), {
    mode: "light",
    place: "menubar",
    size: SIZE,
  });
  const meta = await sharp(shot.image).metadata();
  assert.deepEqual(
    [meta.width, meta.height, meta.channels, meta.hasAlpha],
    [2880, 1800, 3, false],
  );
  assert.deepEqual([shot.window.width, shot.window.height], [760, 1000]);
  // Centred under the icon, 4pt below the 24pt menu bar, at 2×.
  assert.equal(shot.menuBar, 48);
  assert.equal(shot.window.top, 56);
  assert.equal(
    shot.window.left + shot.window.width / 2,
    shot.icon.left + shot.icon.width / 2,
  );
  assert.ok(shot.icon.top + shot.icon.height <= shot.menuBar);
  // Not scaled: the panel's every edge pixel is the fixture's.
  const { left, top, width, height } = shot.window;
  for (const [x, y] of [
    [left, top],
    [left + width - 1, top],
    [left, top + height - 1],
    [left + width - 1, top + height - 1],
  ]) {
    assert.equal(await pixel(shot.image, x, y), "#FF0000");
  }
  assert.notEqual(
    await pixel(shot.image, left - 1, top + height / 2),
    "#FF0000",
  );
  assert.notEqual(
    await pixel(shot.image, left + width, top + height / 2),
    "#FF0000",
  );
});

test("light and dark take the desktop and the menu bar from the tokens", async () => {
  for (const mode of ["light", "dark"] as const) {
    const shot = await composeMacShot(await windowImage(760, 1000), {
      mode,
      place: "menubar",
      size: SIZE,
    });
    assert.equal(
      await pixel(shot.image, 10, SIZE.height - 10),
      tokens.color.canvas[mode].toUpperCase(),
      `${mode} desktop`,
    );
    assert.equal(
      await pixel(shot.image, 10, 10),
      tokens.color.surface[mode].toUpperCase(),
      `${mode} menu bar`,
    );
    assert.equal(
      await pixel(shot.image, 10, shot.menuBar - 1),
      tokens.color.hairline[mode].toUpperCase(),
      `${mode} hairline`,
    );
  }
});

test("the icon is drawn in ink", async () => {
  for (const mode of ["light", "dark"] as const) {
    const shot = await composeMacShot(await windowImage(760, 1000), {
      mode,
      place: "menubar",
      size: SIZE,
    });
    const { data } = await sharp(shot.image)
      .extract({
        left: shot.icon.left,
        top: shot.icon.top,
        width: shot.icon.width,
        height: shot.icon.height,
      })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const ink = tokens.color.ink[mode].toLowerCase();
    const hex = (i: number) =>
      `#${[...data.subarray(i, i + 3)].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    let inked = 0;
    for (let i = 0; i < data.length; i += 3) if (hex(i) === ink) inked++;
    assert.ok(inked > 50, `${mode}: ${inked} ink pixels in the icon`);
  }
});

test("Settings sits centred on the desktop under the menu bar", async () => {
  const shot = await composeMacShot(await windowImage(1040, 900), {
    mode: "dark",
    place: "centre",
    size: SIZE,
  });
  assert.deepEqual(shot.window, {
    left: (2880 - 1040) / 2,
    top: 48 + (1800 - 48 - 900) / 2,
    width: 1040,
    height: 900,
  });
  assert.equal(await pixel(shot.image, 1440, 900), "#FF0000");
});

test("a window that doesn't fit fails instead of being cropped", async () => {
  await assert.rejects(
    composeMacShot(await windowImage(760, 1760), {
      mode: "light",
      place: "menubar",
      size: SIZE,
    }),
  );
  await assert.rejects(
    composeMacShot(await windowImage(2900, 600), {
      mode: "light",
      place: "centre",
      size: SIZE,
    }),
  );
});

test("a capture at 1× is refused, so nothing is scaled up", () => {
  assert.doesNotThrow(() => checkCaptureScale(760, 380));
  assert.throws(
    () => checkCaptureScale(380, 380),
    /captured at 1\.00×, not 2×/,
  );
});
