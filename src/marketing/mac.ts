/**
 * Launching the DEBUG macOS app on a screen route and taking one of its
 * windows, shared by fix-shots.ts (before/after shots) and generate.ts (the
 * Mac App Store set).
 */

import { execFileSync, spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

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

/** -o drops the window shadow, so the image is the window and nothing else. */
export function captureMacWindow(windowId: string, dest: string): void {
  execFileSync("screencapture", ["-x", "-o", "-l", windowId, dest], {
    stdio: "pipe",
    timeout: 60_000,
  });
}
