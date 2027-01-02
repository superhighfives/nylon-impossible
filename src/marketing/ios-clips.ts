/**
 * The landing page's iPhone clips (#1081): Add in one motion and The open
 * todo, for the phone layout. Each is a UI test (LandingClipsUITests.swift)
 * driving the DEBUG app on the `-NylonScreen` sample data, with
 * `-NylonTouches YES` drawing a mark at each tap, recorded by
 * sim-recorder.ts (as fix-shots.ts records its videos) in light and dark,
 * and encoded like the wide clips (encodeRecordedClip) into source/clips/.
 * writeLandingClips takes them from there, with the board's.
 *
 * `generate.ts --capture-ios` runs this after the iPhone stills. Every clip
 * is best-effort: one that fails, or a Mac without ffmpeg, only warns, and
 * the page keeps its committed clip. None of them is in
 * capture-status.json, so a clip never holds the iPhone set back.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  IPHONE_CLIP_KEYS,
  LANDING_CLIPS,
  LANDING_MODES,
  type LandingClip,
  type LandingClipKey,
  type LandingMode,
} from "@nylon-impossible/shared/landing-media";
import { encodeRecordedClip } from "./landing-clips";
import {
  recordUITest,
  runStreaming,
  UI_TEST_SCHEME,
  warmUpRecorder,
} from "./sim-recorder";
import { describeError, ensureBooted } from "./simulator";

export interface IOSClipOptions {
  /** The simulator to record on, already created. */
  udid: string;
  /** The Xcode project, absolute. */
  project: string;
  derivedData: string;
  /** Where the encoded clips go: source/clips/. */
  outDir: string;
  /** The zone the app runs in, as the stills' launches pin it. */
  timeZone: string;
}

/** What captureIOSClips runs, swapped out by its tests. */
export interface IOSClipSteps {
  hasFfmpeg(): boolean;
  /** build-for-testing; resolves with its exit code. */
  build(args: string[]): Promise<number | null>;
  boot(udid: string): Promise<void>;
  appearance(udid: string, mode: LandingMode): void;
  warmUp(udid: string, path: string): Promise<void>;
  /** Run and record a UI test; resolves with its exit code. */
  record: typeof recordUITest;
  encode: typeof encodeRecordedClip;
}

const realSteps: IOSClipSteps = {
  hasFfmpeg: () => {
    try {
      execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  },
  build: (args) =>
    runStreaming("xcodebuild", ["build-for-testing", ...args, "-quiet"]),
  boot: ensureBooted,
  appearance: (udid, mode) => {
    spawnSync("xcrun", ["simctl", "ui", udid, "appearance", mode], {
      stdio: "pipe",
      timeout: 30_000,
    });
  },
  warmUp: warmUpRecorder,
  record: recordUITest,
  encode: encodeRecordedClip,
};

/** Every file encodeRecordedClip writes for a clip in a mode. */
function clipOutputs(clip: LandingClip, mode: LandingMode, outDir: string) {
  return [
    `${clip.name}-${mode}.mp4`,
    `${clip.name}-${mode}@2x.mp4`,
    `${clip.name}-${mode}-first.png`,
  ].map((file) => join(outDir, file));
}

/** Say a clip wasn't recorded, and that the page keeps its committed one. */
function warnNotRecorded(name: string, reason: string): void {
  console.log(
    `::warning title=No iPhone clip::${name} wasn't recorded (${reason}); the landing page keeps its committed clip`,
  );
}

function warnEach(keys: LandingClipKey[], reason: string): void {
  for (const key of keys) warnNotRecorded(LANDING_CLIPS[key].name, reason);
}

/**
 * Record and encode every iPhone clip in each theme. Never throws: each
 * clip that isn't recorded warns, and leaves none of its files behind.
 * Resolves with the names of the clips recorded, `<clip>-<mode>`.
 */
export async function captureIOSClips(
  options: IOSClipOptions,
  steps: IOSClipSteps = realSteps,
): Promise<string[]> {
  const keys = IPHONE_CLIP_KEYS;
  const recorded: string[] = [];
  if (!steps.hasFfmpeg()) {
    warnEach(keys, "ffmpeg isn't installed");
    return recorded;
  }
  const { udid, derivedData, outDir } = options;
  const xcodebuildArgs = [
    "-project",
    options.project,
    "-scheme",
    UI_TEST_SCHEME,
    "-destination",
    `platform=iOS Simulator,id=${udid}`,
    "-derivedDataPath",
    derivedData,
  ];
  try {
    // Build, then boot: a build beside a booting simulator starves
    // CoreSimulator (#445).
    console.log("  Building the UI tests for the iPhone clips…");
    const built = await steps.build(xcodebuildArgs);
    if (built !== 0) throw new Error(`build-for-testing exited with ${built}`);
    await steps.boot(udid);
    await steps.warmUp(udid, join(derivedData, "warmup.mp4"));
  } catch (err) {
    warnEach(keys, describeError(err).slice(0, 200));
    return recorded;
  }
  mkdirSync(outDir, { recursive: true });
  mkdirSync(derivedData, { recursive: true });
  for (const key of keys) {
    const clip: LandingClip = LANDING_CLIPS[key];
    const test = clip.iphoneTest;
    if (!test) continue;
    for (const mode of LANDING_MODES) {
      const name = `${clip.name}-${mode}`;
      const outputs = clipOutputs(clip, mode, outDir);
      // The recordings sit in the derived data, which nothing else clears.
      const raw = join(derivedData, `${name}.raw.mp4`);
      for (const file of outputs) rmSync(file, { force: true });
      try {
        steps.appearance(udid, mode);
        const exit = await steps.record({
          udid,
          xcodebuildArgs,
          test,
          raw,
          env: {
            ...process.env,
            // TEST_RUNNER_ reaches the test's own environment.
            TEST_RUNNER_NYLON_DARK: mode === "dark" ? "1" : "0",
            TEST_RUNNER_NYLON_TZ: options.timeZone,
          },
        });
        // A test that failed recorded something other than the clip.
        if (exit !== 0) throw new Error(`${test} exited with ${exit}`);
        steps.encode(key, mode, raw, outDir);
        if (!outputs.every((file) => existsSync(file)))
          throw new Error("the encode left files out");
        recorded.push(name);
        console.log(`  → clip ${name}`);
      } catch (err) {
        for (const file of outputs) rmSync(file, { force: true });
        warnNotRecorded(name, describeError(err).slice(0, 200));
      } finally {
        rmSync(raw, { force: true });
      }
    }
  }
  return recorded;
}
