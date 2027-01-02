/**
 * Recording a UI test on the simulator with `simctl io recordVideo`, from
 * the line where the test prints GESTURE_MARKER to its end. fix-shots.ts
 * makes a GIF of it for an Apple fix PR; ios-clips.ts makes the landing
 * page's iPhone clips (#1081).
 */

import { spawn } from "node:child_process";
import { existsSync, rmSync, statSync } from "node:fs";

export const UI_TEST_SCHEME = "Nylon Impossible UI Tests";
export const UI_TEST_TARGET = "Nylon ImpossibleUITests";
/**
 * Printed by the test a few seconds before the gesture: recording starts
 * when it appears, so the test waits for the recorder before it moves.
 */
export const GESTURE_MARKER = "FIX-SHOTS-GESTURE";

/** Run a command, echoing its output, and resolve with its exit code. */
export function runStreaming(
  cmd: string,
  args: string[],
  {
    onLine,
    timeout,
    env,
  }: {
    onLine?: (line: string) => void;
    timeout?: number;
    env?: NodeJS.ProcessEnv;
  } = {},
): Promise<number | null> {
  const child = spawn(cmd, args, {
    stdio: ["ignore", "pipe", "inherit"],
    env,
  });
  let pending = "";
  child.stdout.on("data", (chunk: Buffer) => {
    process.stdout.write(chunk);
    pending += chunk.toString();
    for (let i = pending.indexOf("\n"); i >= 0; i = pending.indexOf("\n")) {
      onLine?.(pending.slice(0, i));
      pending = pending.slice(i + 1);
    }
  });
  const timer = timeout
    ? setTimeout(() => child.kill("SIGTERM"), timeout)
    : undefined;
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

export interface Recording {
  process: ReturnType<typeof spawn>;
  /** Resolves true once recordVideo reports it has started, false after 3 minutes. */
  started: Promise<boolean>;
}

export function startRecording(udid: string, path: string): Recording {
  const recorder = spawn(
    "xcrun",
    ["simctl", "io", udid, "recordVideo", "--codec=h264", "--force", path],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  recorder.stderr?.on("data", (chunk: Buffer) =>
    process.stdout.write(`  [recordVideo] ${chunk}`),
  );
  const started = new Promise<boolean>((resolve) => {
    const fallback = setTimeout(() => resolve(false), 180_000);
    recorder.stderr?.on("data", (chunk: Buffer) => {
      if (chunk.toString().includes("Recording started")) {
        clearTimeout(fallback);
        resolve(true);
      }
    });
    recorder.on("exit", () => {
      clearTimeout(fallback);
      resolve(false);
    });
  });
  return { process: recorder, started };
}

/** SIGINT makes recordVideo finish the file; until it exits, ffmpeg can't open it. */
export async function stopRecording({
  process: recorder,
}: Recording): Promise<string> {
  if (recorder.exitCode !== null || recorder.signalCode !== null) {
    return `had already exited with ${recorder.signalCode ?? recorder.exitCode}`;
  }
  const exited = new Promise<string>((resolve) => {
    const fallback = setTimeout(
      () => resolve("was still running after 60s"),
      60_000,
    );
    recorder.on("exit", (code, signal) => {
      clearTimeout(fallback);
      resolve(`exited with ${signal ?? code}`);
    });
  });
  recorder.kill("SIGINT");
  return exited;
}

/** Kill a recorder that's still running (a throw, or one that ignored SIGINT). */
export function killRecording(recording: Recording | undefined): void {
  const r = recording?.process;
  if (r && r.exitCode === null && r.signalCode === null) r.kill("SIGKILL");
}

/**
 * Warm the recorder up with a throwaway recording. The first recordVideo
 * on a fresh simulator took ~2 minutes to start; later ones start at once.
 */
export async function warmUpRecorder(
  udid: string,
  path: string,
): Promise<void> {
  const warmup = startRecording(udid, path);
  try {
    console.log(
      `  Warming up the recorder: ${(await warmup.started) ? "started" : "didn't start in 3 minutes"}.`,
    );
    await stopRecording(warmup);
  } finally {
    killRecording(warmup);
    rmSync(path, { force: true });
  }
}

/**
 * Run one UI test (`Class/testMethod`) with `test-without-building`, and
 * record it into `raw` from its GESTURE_MARKER line to its end. Cutting
 * the gesture out of a whole-test recording didn't work: the file's
 * timeline doesn't follow the clock, so cuts landed before the gesture or
 * after the app had quit. Resolves with the test's exit code; throws when
 * nothing was recorded.
 */
export async function recordUITest({
  udid,
  xcodebuildArgs,
  test,
  raw,
  env,
}: {
  udid: string;
  /** -project, -scheme, -destination and -derivedDataPath. */
  xcodebuildArgs: string[];
  test: string;
  raw: string;
  env?: NodeJS.ProcessEnv;
}): Promise<number | null> {
  let recording: Recording | undefined;
  try {
    console.log(`  Running ${test}…`);
    const exit = await runStreaming(
      "xcodebuild",
      [
        "test-without-building",
        ...xcodebuildArgs,
        `-only-testing:${UI_TEST_TARGET}/${test}`,
      ],
      {
        onLine: (line) => {
          if (recording === undefined && line.includes(GESTURE_MARKER))
            recording = startRecording(udid, raw);
        },
        timeout: 15 * 60_000,
        env,
      },
    );
    if (!recording)
      throw new Error("the test never printed its gesture marker");
    const stopped = await stopRecording(recording);
    if (!existsSync(raw))
      throw new Error(`recordVideo wrote no file (${stopped})`);
    console.log(
      `  recordVideo ${stopped}; ${Math.round(statSync(raw).size / 1024)} KB.`,
    );
    return exit;
  } finally {
    killRecording(recording);
  }
}
