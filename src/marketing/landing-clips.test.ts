/**
 * The landing page's clips (#968, slice 2): each is cut from the region its
 * still is, at twice the width the page shows it at 2×; Keyboard first
 * presses only keys the board has, inside the clip; and recordClip and
 * encodeClip make an MP4 of the right size from a real page, where ffmpeg
 * is installed.
 *
 *   bun run marketing:test
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  LANDING_CLIPS,
  LANDING_KEY_HOLD,
  LANDING_STILLS,
  litKeyAt,
  WIDE_CLIP_KEYS,
} from "@nylon-impossible/shared/landing-media";
import { chromium } from "playwright";
import sharp from "sharp";
import { landingClipFiles, writeLandingClips } from "./landing";
import {
  assertClipFont,
  CLIP_FPS,
  CLIP_SCENES,
  CLIP_VIEWPORT,
  click,
  clipContextOptions,
  clipPageSetup,
  clipViewport,
  encodeClip,
  installPointer,
  POINTER_GLIDE,
  recordClip,
} from "./landing-clips";

test("every wide clip has a scene, and every scene a clip", () => {
  // The iPhone clips are UI tests instead (ios-clips.test.ts).
  assert.deepEqual(
    CLIP_SCENES.map((s) => s.clip).sort(),
    [...WIDE_CLIP_KEYS].sort(),
  );
  for (const scene of CLIP_SCENES) {
    const { duration } = LANDING_CLIPS[scene.clip];
    for (const step of scene.steps) {
      assert.ok(step.at >= 0 && step.at < duration, `${scene.clip} ${step.at}`);
    }
  }
});

test("a scene that clicks has a pointer to show it, resting inside its clip's frame", () => {
  for (const scene of CLIP_SCENES) {
    if (scene.clip === "keyboard") {
      assert.equal(scene.pointer, undefined);
      continue;
    }
    const at = scene.pointer;
    assert.ok(at, scene.clip);
    const still = LANDING_STILLS[LANDING_CLIPS[scene.clip].still];
    const area = clipViewport(scene.clip);
    const crop = "crop" in still ? still.crop : undefined;
    const [left, top, width, height] = crop
      ? [crop.left / 2, crop.top / 2, crop.width / 2, crop.height / 2]
      : [0, 0, area.width, area.height];
    assert.ok(at.x > left && at.x < left + width, `${scene.clip} x`);
    assert.ok(at.y > top && at.y < top + height, `${scene.clip} y`);
  }
});

test("clips and stills are only recorded on macOS, where the text is SF", () => {
  assert.doesNotThrow(() => assertClipFont("darwin"));
  assert.throws(() => assertClipFont("linux"), /macOS/);
});

test("each clip file is its still's size, so the 2× one is twice the page's width", () => {
  for (const f of landingClipFiles()) {
    const still = LANDING_STILLS[f.clip.still];
    assert.equal(f.width, still.width * f.density, f.file);
    assert.equal(f.height, still.height * f.density, f.file);
    // yuv420p needs even sides.
    assert.equal(f.width % 2, 0, f.file);
    assert.equal(f.height % 2, 0, f.file);
  }
  const hero = landingClipFiles().find(
    (f) => f.file === "clip-hero-light@2x.mp4",
  );
  assert.ok(hero && hero.width >= 2304);
});

test("Keyboard first presses each key inside the clip, lit no longer than the gap to the next", () => {
  const { keys, duration } = LANDING_CLIPS.keyboard;
  for (const [i, press] of keys.entries()) {
    assert.ok(press.at + LANDING_KEY_HOLD <= duration, press.command);
    const next = keys[i + 1];
    // A key's light never runs into the next key's.
    if (next) {
      assert.ok(next.at - press.at >= LANDING_KEY_HOLD - 1e-9, press.command);
    }
    assert.equal(litKeyAt(keys, press.at), i);
    assert.equal(litKeyAt(keys, press.at + LANDING_KEY_HOLD - 0.01), i);
    const back2back =
      next && Math.abs(next.at - (press.at + LANDING_KEY_HOLD)) < 1e-9;
    if (!back2back) {
      assert.equal(litKeyAt(keys, press.at + LANDING_KEY_HOLD), undefined);
    }
  }
  assert.equal(litKeyAt(keys, 0), undefined);
});

test("the touch mark glides to what it clicks, on the zoomed board", async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext(
      clipContextOptions("light", "UTC"),
    );
    await clipPageSetup(context);
    const page = await context.newPage();
    await page.route("https://clip.test/", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<html><head></head><body style='margin:0'><button id=b style='position:absolute;left:600px;top:300px;width:100px;height:40px' onclick='this.dataset.hit=1'>Go</button></body></html>",
      }),
    );
    await page.goto("https://clip.test/");
    await installPointer(page, { x: 100, y: 100 });
    await click(page, page.locator("#b"));
    assert.equal(await page.locator("#b").getAttribute("data-hit"), "1");
    // The disc's centre sits on the button's centre.
    const box = await page.locator("#nylon-pointer").boundingBox();
    assert.ok(box);
    const zoom = CLIP_VIEWPORT.scale;
    const x = (box.x + box.width / 2) / zoom;
    const y = (box.y + box.height / 2) / zoom;
    assert.ok(Math.abs(x - 650) <= 1, `x ${x}`);
    assert.ok(Math.abs(y - 320) <= 1, `y ${y}`);
  } finally {
    await browser.close();
  }
});

/**
 * The touch mark's centre in each recorded frame, in the frame's pixels, or
 * null where it isn't drawn: on a white page it's the only thing that isn't.
 */
async function markCentres(frames: string): Promise<(number | null)[]> {
  const files = readdirSync(frames)
    .filter((f) => f.endsWith(".jpg"))
    .sort();
  const centres: (number | null)[] = [];
  for (const file of files) {
    const { data, info } = await sharp(join(frames, file))
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let sum = 0;
    let count = 0;
    for (let i = 0; i < data.length; i++) {
      if (data[i] < 200) {
        sum += i % info.width;
        count++;
      }
    }
    centres.push(count > 50 ? sum / count : null);
  }
  return centres;
}

test("a recorded glide takes the clip's time, easing in and out, never jumping", async () => {
  const dir = mkdtempSync(join(tmpdir(), "landing-glide-"));
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext(
      clipContextOptions("light", "UTC"),
    );
    await clipPageSetup(context);
    const page = await context.newPage();
    await page.route("https://clip.test/", (route) =>
      route.fulfill({
        contentType: "text/html",
        // Done's region is CSS x 240–1040, y 64–664. The target is clear,
        // so the mark is all that's drawn.
        body: "<html><head></head><body style='margin:0;background:#fff;color:#000'><button id=b style='position:absolute;left:880px;top:380px;width:40px;height:40px;opacity:0'>Go</button></body></html>",
      }),
    );
    await page.goto("https://clip.test/");
    const frames = join(dir, "frames");
    await recordClip(
      page,
      {
        clip: "done",
        pointer: { x: 300, y: 400 },
        steps: [{ at: 0.5, run: (p) => click(p, p.locator("#b")) }],
      },
      frames,
    );
    const all = await markCentres(frames);
    // The glide starts at 0.5 s and takes POINTER_GLIDE of the clip's time.
    // A CSS transition ran on the wall's time instead: the mark arrived in
    // 11 or 12 frames, in uneven steps, and once a frame went back (#978).
    const start = 0.5 * CLIP_FPS;
    const length = Math.ceil(POINTER_GLIDE / (1000 / CLIP_FPS));
    const end = all.at(-1);
    const late = all[start + length - 4];
    assert.ok(end != null && late != null);
    assert.ok(end - late > 10, `nearly there 4 frames early: ${late} of ${end}`);
    assert.ok(Math.abs((all[start + length + 1] ?? 0) - end) <= 1, "not there on time");
    const centres = all.filter((c): c is number => c !== null);
    const moving = centres
      .slice(1)
      .map((c, i) => c - centres[i])
      .filter((d) => Math.abs(d) > 0.5);
    const peak = moving.indexOf(Math.max(...moving));
    for (const [i, d] of moving.entries()) {
      const before = moving[i - 1];
      if (before === undefined) continue;
      const ok = i <= peak ? d >= before - 1.5 : d <= before + 1.5;
      assert.ok(ok, `step ${i}: ${moving.map((m) => m.toFixed(0)).join(" ")}`);
    }
  } finally {
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

/** How much ink each frame of an MP4 has (darkness summed), at 640 px wide. */
function loopDarkness(path: string): number[] {
  const raw = execFileSync(
    "ffmpeg",
    ["-v", "error", "-i", path, "-vf", "scale=640:-2", "-pix_fmt", "gray", "-f", "rawvideo", "-"],
    { maxBuffer: 1 << 28 },
  );
  const probe = execFileSync("ffprobe", [
    "-v", "error", "-select_streams", "v:0", "-count_frames",
    "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", path,
  ]).toString();
  const frames = Number(probe.trim());
  const size = raw.length / frames;
  return Array.from({ length: frames }, (_, f) => {
    let ink = 0;
    for (let i = f * size; i < (f + 1) * size; i++) ink += 255 - raw[i];
    return ink;
  });
}

function hasFfmpeg(): boolean {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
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

test("records a page at 2× and writes the clip's MP4s and posters at their sizes", {
  skip: !hasFfmpeg() && "ffmpeg isn't installed",
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "landing-clips-"));
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext(
      clipContextOptions("light", "UTC"),
    );
    await clipPageSetup(context);
    const page = await context.newPage();
    await page.route("https://clip.test/", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<html><head></head><body style='margin:0'><p id=p style='margin:300px'>Nylon</p></body></html>",
      }),
    );
    await page.goto("https://clip.test/");
    // The board lays out at 1440 CSS px.
    assert.equal(
      await page.evaluate(() => document.documentElement.clientWidth),
      CLIP_VIEWPORT.width,
    );
    const frames = join(dir, "frames");
    await recordClip(
      page,
      {
        clip: "add",
        steps: [
          {
            at: 0.2,
            run: (p) =>
              p.evaluate(() => {
                const p = document.getElementById("p");
                if (p) p.textContent = "Call the dentist friday";
              }),
          },
        ],
      },
      frames,
    );
    // One frame per 1/30 s of the clip, each cut to the clip's region.
    const add = LANDING_STILLS.add;
    assert.ok("crop" in add);
    const first = await sharp(join(frames, "f00000.jpg")).metadata();
    assert.equal(first.width, add.crop.width);
    assert.equal(first.height, add.crop.height);
    const count = readdirSync(frames).filter((f) => f.endsWith(".jpg")).length;
    assert.equal(count, LANDING_CLIPS.add.duration * CLIP_FPS);
    const clips = join(dir, "clips");
    const out = join(dir, "out");
    encodeClip("add", "light", frames, clips);
    // Add ends changed ("Call the dentist friday" for "Nylon"), so it
    // crossfades: the loop ends on its first frame, and never lightens to
    // the background on the way, as the old dip did (#978).
    const dark = loopDarkness(join(clips, "clip-add-light.mp4"));
    const start = dark[0];
    const end = dark[dark.length - Math.round(0.6 * CLIP_FPS) - 2];
    assert.ok(Math.abs(dark[dark.length - 1] - start) <= start * 0.05);
    for (const d of dark.slice(-Math.round(0.6 * CLIP_FPS))) {
      assert.ok(d >= Math.min(start, end) * 0.9, `${d} of ${start}, ${end}`);
    }
    await writeLandingClips(clips, out);
    for (const f of landingClipFiles()) {
      const path = join(out, f.file);
      if (f.clip.name !== "clip-add" || f.mode !== "light") {
        assert.ok(!existsSync(path), f.file);
        continue;
      }
      const size =
        f.kind === "video"
          ? mp4Size(path)
          : await sharp(path)
              .metadata()
              .then((m) => ({ width: m.width, height: m.height }));
      assert.deepEqual(size, { width: f.width, height: f.height }, f.file);
    }
  } finally {
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
