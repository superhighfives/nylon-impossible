/**
 * The landing page's iPhone clips (#1081): each names a UI test that
 * exists, a clip that fails to record only warns and leaves nothing
 * behind (so the page keeps its committed clip), and a simulator-sized
 * recording encodes to its still's size.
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
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  IPHONE_CLIP_KEYS,
  LANDING_CLIPS,
  LANDING_STILLS,
  type LandingClip,
} from "@nylon-impossible/shared/landing-media";
import sharp from "sharp";
import { captureIOSClips, type IOSClipSteps } from "./ios-clips";
import { landingClipFiles, writeLandingClips } from "./landing";
import { encodeRecordedClip } from "./landing-clips";
import { GESTURE_MARKER } from "./sim-recorder";

const UI_TESTS = join(
  import.meta.dirname,
  "../ios/Nylon Impossible/Nylon ImpossibleUITests",
);

test("every iPhone clip is a UI test that marks where its recording starts", () => {
  assert.deepEqual([...IPHONE_CLIP_KEYS].sort(), ["addPhone", "detailPhone"]);
  for (const key of IPHONE_CLIP_KEYS) {
    const clip: LandingClip = LANDING_CLIPS[key];
    const [cls, method] = (clip.iphoneTest ?? "").split("/");
    const source = readFileSync(join(UI_TESTS, `${cls}.swift`), "utf8");
    assert.match(source, new RegExp(`class ${cls}\\b`));
    assert.match(source, new RegExp(`func ${method}\\(`));
    assert.ok(source.includes(GESTURE_MARKER));
    // Its still keeps even sides, which H.264 needs.
    const still = LANDING_STILLS[clip.still];
    assert.equal(still.width % 2, 0, clip.name);
    assert.equal(still.height % 2, 0, clip.name);
  }
});

/** Steps that succeed, with `record` and `encode` the test's to change. */
function fakeSteps(over: Partial<IOSClipSteps> = {}): IOSClipSteps {
  return {
    hasFfmpeg: () => true,
    build: async () => 0,
    boot: async () => {},
    appearance: () => {},
    warmUp: async () => {},
    record: async ({ raw }) => {
      writeFileSync(raw, "raw");
      return 0;
    },
    encode: (key, mode, _raw, outDir) => {
      const name = `${LANDING_CLIPS[key].name}-${mode}`;
      for (const file of [`${name}.mp4`, `${name}@2x.mp4`, `${name}-first.png`])
        writeFileSync(join(outDir, file), "x");
    },
    ...over,
  };
}

/** Run with console.log captured: what it resolved with, and the warnings. */
async function run(steps: IOSClipSteps, dir: string) {
  const lines: string[] = [];
  const log = console.log;
  console.log = (...args: unknown[]) => lines.push(args.join(" "));
  try {
    const recorded = await captureIOSClips(
      {
        udid: "SIM",
        project: "/x.xcodeproj",
        derivedData: join(dir, "derived"),
        outDir: join(dir, "clips"),
        timeZone: "America/Los_Angeles",
      },
      steps,
    );
    return {
      recorded,
      warnings: lines.filter((l) => l.startsWith("::warning")),
    };
  } finally {
    console.log = log;
  }
}

test("a clip that fails to record only warns, and leaves none of its files", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ios-clips-"));
  try {
    const clips = join(dir, "clips");
    const { recorded, warnings } = await run(
      fakeSteps({
        record: async ({ test, raw, env }) => {
          writeFileSync(raw, "raw");
          // Add: the light recording throws, the dark test fails.
          if (test.endsWith("testAddingATodo")) {
            if (env?.TEST_RUNNER_NYLON_DARK === "0") throw new Error("boom");
            return 65;
          }
          return 0;
        },
        encode: (key, mode, raw, outDir) => {
          assert.ok(existsSync(raw));
          // Detail dark: the encode writes half its files, then fails.
          const name = `${LANDING_CLIPS[key].name}-${mode}`;
          writeFileSync(join(outDir, `${name}.mp4`), "x");
          if (mode === "dark") throw new Error("ffmpeg fell over");
          writeFileSync(join(outDir, `${name}@2x.mp4`), "x");
          writeFileSync(join(outDir, `${name}-first.png`), "x");
        },
      }),
      dir,
    );
    assert.deepEqual(recorded, ["clip-detail-phone-light"]);
    assert.equal(warnings.length, 3);
    for (const name of [
      "clip-add-phone-light",
      "clip-add-phone-dark",
      "clip-detail-phone-dark",
    ]) {
      assert.ok(
        warnings.some(
          (w) => w.includes(name) && w.includes("keeps its committed clip"),
        ),
        name,
      );
    }
    // Only the recorded clip's files, and no raw recordings left over.
    assert.deepEqual(readdirSync(clips).sort(), [
      "clip-detail-phone-light-first.png",
      "clip-detail-phone-light.mp4",
      "clip-detail-phone-light@2x.mp4",
    ]);
    assert.deepEqual(
      existsSync(join(dir, "derived")) ? readdirSync(join(dir, "derived")) : [],
      [],
    );

    // The landing step then writes that clip alone; the page keeps the rest.
    const out = join(dir, "out");
    const log = console.log;
    console.log = () => {};
    try {
      await writeLandingClips(clips, out).catch(() => {});
    } finally {
      console.log = log;
    }
    for (const f of landingClipFiles()) {
      if (f.clip.name === "clip-add-phone")
        assert.ok(!existsSync(join(out, f.file)), f.file);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("without ffmpeg, or when the UI tests don't build, every clip warns and nothing throws", async () => {
  for (const steps of [
    fakeSteps({ hasFfmpeg: () => false }),
    fakeSteps({ build: async () => 65 }),
    fakeSteps({
      boot: async () => {
        throw new Error("the simulator wouldn't boot");
      },
    }),
  ]) {
    const dir = mkdtempSync(join(tmpdir(), "ios-clips-"));
    try {
      const { recorded, warnings } = await run(steps, dir);
      assert.deepEqual(recorded, []);
      assert.equal(warnings.length, IPHONE_CLIP_KEYS.length);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function hasFfmpeg(): boolean {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

test("encodes a simulator recording to its still's size, cut as the still is", {
  skip: !hasFfmpeg() && "ffmpeg isn't installed",
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "ios-clips-"));
  try {
    // A 6.9" iPhone's screen, as recordVideo writes it: 1320×2868, at a
    // rate that isn't the clip's.
    const recording = join(dir, "raw.mp4");
    const clip = LANDING_CLIPS.addPhone;
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      `testsrc=size=1320x2868:rate=24:duration=${clip.duration + 2}`,
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      recording,
    ]);
    const out = join(dir, "clips");
    encodeRecordedClip("addPhone", "light", recording, out);
    const still = LANDING_STILLS[clip.still];
    for (const density of [1, 2]) {
      const file = join(
        out,
        `${clip.name}-light${density === 2 ? "@2x" : ""}.mp4`,
      );
      const probe = execFileSync("ffprobe", [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=codec_name,width,height,r_frame_rate:format=duration",
        "-of",
        "json",
        file,
      ]).toString();
      const info = JSON.parse(probe);
      assert.equal(info.streams[0].codec_name, "h264");
      assert.equal(info.streams[0].width, still.width * density);
      assert.equal(info.streams[0].height, still.height * density);
      assert.equal(info.streams[0].r_frame_rate, "30/1");
      assert.ok(Math.abs(Number(info.format.duration) - clip.duration) < 0.1);
    }
    // The first frame, cut the same, for the poster.
    const first = await sharp(
      join(out, `${clip.name}-light-first.png`),
    ).metadata();
    assert.ok("crop" in still);
    assert.equal(first.width, still.crop.width);
    assert.equal(first.height, still.crop.height);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
