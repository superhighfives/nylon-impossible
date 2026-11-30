/**
 * Launching the DEBUG macOS app on a screen route and taking one of its
 * windows, shared by fix-shots.ts (before/after shots) and generate.ts (the
 * Mac App Store set).
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

// The app's largest on-screen window, by pid, as "<number> <width> <height>"
// (points). Window numbers come from CGWindowList; owner and bounds need no
// Screen Recording permission. Only normal windows (layer 0) unless the
// second argument is "any": the popover's panel floats above them.
const WINDOW_SWIFT = `
import CoreGraphics
import Foundation
let pid = Int32(CommandLine.arguments[1])!
let anyLayer = CommandLine.arguments.count > 2 && CommandLine.arguments[2] == "any"
let info = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
let windows = info.compactMap { w -> (Int, Double, Double)? in
  guard (w[kCGWindowOwnerPID as String] as? Int32) == pid, anyLayer || (w[kCGWindowLayer as String] as? Int) == 0,
        let n = w[kCGWindowNumber as String] as? Int, let b = w[kCGWindowBounds as String] as? [String: Double]
  else { return nil }
  return (n, b["Width"] ?? 0, b["Height"] ?? 0)
}
guard let best = windows.max(by: { $0.1 * $0.2 < $1.1 * $1.2 }) else { exit(1) }
print("\\(best.0) \\(Int(best.1)) \\(Int(best.2))")
`;

export interface MacWindow {
  id: string;
  /** In points. */
  width: number;
  height: number;
}

/** Write the window finder into `dir` (a DerivedData folder) and return its path. */
export function writeWindowScript(dir: string): string {
  const path = join(dir, "window-id.swift");
  writeFileSync(path, WINDOW_SWIFT);
  return path;
}

export function appPid(app: string): string | undefined {
  const result = spawnSync("pgrep", ["-nf", `${app}/Contents/MacOS/`], {
    encoding: "utf8",
  });
  return result.status === 0 ? result.stdout.trim() : undefined;
}

export function quitMacApp(app: string): void {
  spawnSync("pkill", ["-f", `${app}/Contents/MacOS/`], { stdio: "pipe" });
}

/**
 * Launch the app with `args`, pinned to `timeZone`. Through `open`, not the
 * binary: launched directly, the app never activates and puts up no window.
 */
export function launchMacApp(
  app: string,
  timeZone: string,
  args: string[],
): void {
  execFileSync(
    "open",
    ["-n", "-F", "-a", app, "--env", `TZ=${timeZone}`, "--args", ...args],
    {
      stdio: "pipe",
      timeout: 60_000,
    },
  );
}

export function findMacWindow(
  script: string,
  pid: string,
  anyLayer = false,
): MacWindow {
  const out = execFileSync(
    "swift",
    [script, pid, ...(anyLayer ? ["any"] : [])],
    {
      encoding: "utf8",
      timeout: 120_000,
    },
  ).trim();
  const [id, width, height] = out.split(" ");
  return { id, width: Number(width), height: Number(height) };
}

export const HELPER_NO_PERMISSION =
  "the capture helper has no Screen Recording permission: System Settings → Privacy & Security → Screen & System Audio Recording";

/**
 * The foreman's capture helper (scripts/foreman/capture-helper), the one
 * program on the Mac mini that holds Screen Recording (#875).
 * `foreman.sh install` builds it; foreman.sh passes its path in.
 */
export function captureHelperPath(
  env: NodeJS.ProcessEnv = process.env,
): string {
  return (
    env.NYLON_CAPTURE_HELPER || join(homedir(), ".foreman/bin/NylonCapture.app")
  );
}

/** The helper's one-line report (its `<dest>.error`), as the line a log shows. */
export function helperError(
  windowId: string,
  report: string | undefined,
): string {
  switch (report) {
    case "no-permission":
      return HELPER_NO_PERMISSION;
    case "no-window":
      return `the capture helper found no window ${windowId} on screen`;
    case undefined:
    case "":
      return "the capture helper wrote no image";
    default:
      return `the capture helper failed: ${report}`;
  }
}

/** screencapture's failure, as the line a log shows. */
export function screencaptureError(helper: string, err: unknown): string {
  const stderr = String((err as { stderr?: unknown }).stderr ?? "").trim();
  const message = err instanceof Error ? err.message : String(err);
  if (/could not create image/i.test(`${stderr} ${message}`)) {
    return `no capture helper at ${helper}, and screencapture has no Screen Recording permission: \`foreman.sh install\` builds the helper`;
  }
  return `screencapture failed: ${stderr || message}`.split("\n")[0];
}

/**
 * The window as a PNG at `dest`, without its shadow. Through the capture
 * helper when it's installed, else `screencapture -o` (a local run on the
 * owner's Mac, where the terminal holds the permission).
 *
 * The helper starts through `open`, so macOS checks Screen Recording against
 * the helper itself, not against the shell or launchd job that started this
 * process. `open` passes back neither its output nor its exit status, so the
 * helper reports a failure in `<dest>.error`. `-g` keeps it from taking
 * focus, which would close the menu bar panel.
 */
export function captureMacWindow(
  windowId: string,
  dest: string,
  helper = captureHelperPath(),
): void {
  const out = resolve(dest);
  if (existsSync(helper)) {
    const errorFile = `${out}.error`;
    rmSync(out, { force: true });
    rmSync(errorFile, { force: true });
    execFileSync("open", ["-W", "-n", "-g", helper, "--args", windowId, out], {
      stdio: "pipe",
      timeout: 60_000,
    });
    const report = existsSync(errorFile)
      ? readFileSync(errorFile, "utf8").trim()
      : undefined;
    rmSync(errorFile, { force: true });
    if (report !== undefined || !existsSync(out))
      throw new Error(helperError(windowId, report));
    return;
  }
  try {
    // -o drops the window shadow, so the image is the window and nothing else.
    execFileSync("screencapture", ["-x", "-o", "-l", windowId, out], {
      stdio: "pipe",
      timeout: 60_000,
    });
  } catch (err) {
    throw new Error(screencaptureError(helper, err));
  }
}
