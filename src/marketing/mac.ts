/**
 * Launching the DEBUG macOS app on a screen route and taking one of its
 * windows, shared by fix-shots.ts (before/after shots) and generate.ts (the
 * Mac App Store set).
 *
 * On this Mac, or, when foreman.sh passes NYLON_MAC_VM, in the foreman's
 * macOS VM (scripts/foreman/README.md, "The Mac VM"): the Mac mini is locked
 * and headless, and the VM's own session is neither. In the VM every command
 * runs through `tart exec`, and the app and the window finder are copied in.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { MAC_SCALE } from "./mac-shots";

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

/** Where the app and the window finder go inside the VM. */
const VM_DIR = "/tmp/nylon";

interface MacVm {
  /** The patched Tart (README, "The Mac VM"). */
  tart: string;
  name: string;
}

function macVm(env: NodeJS.ProcessEnv = process.env): MacVm | undefined {
  if (!env.NYLON_MAC_VM) return undefined;
  return { tart: env.NYLON_TART || "tart", name: env.NYLON_MAC_VM };
}

/** `cmd args` as run where the app runs: here, or in the VM. */
function onMac(cmd: string, args: string[]): [string, string[]] {
  const vm = macVm();
  return vm ? [vm.tart, ["exec", vm.name, cmd, ...args]] : [cmd, args];
}

export interface MacApp {
  /** The app's path where it runs. */
  app: string;
  /** The compiled window finder's path where it runs. */
  finder: string;
}

/**
 * In the VM, check its scale first. Then compile the window finder into
 * `dir` (a DerivedData folder) and, in the VM, copy the app and the finder
 * in. The VM's `swift` is the Xcode shim with no Xcode behind it, so the
 * finder is built here.
 */
export function prepareMac(app: string, dir: string): MacApp {
  const vm = macVm();
  if (vm) checkVmScale(vm);
  const source = join(dir, "window-id.swift");
  const finder = join(dir, "window-id");
  writeFileSync(source, WINDOW_SWIFT);
  execFileSync("swiftc", ["-O", source, "-o", finder], {
    stdio: "pipe",
    timeout: 300_000,
  });
  if (!vm) return { app, finder };

  // tar keeps the bundle's symlinks and modes; stdin is the one way in.
  execFileSync(
    "sh",
    [
      "-c",
      'tar -cf - -C "$1" "$2" -C "$3" "$4" | "$5" exec -i "$6" sh -c "rm -rf $7 && mkdir -p $7 && tar -xf - -C $7"',
      "sh",
      dirname(app),
      basename(app),
      dir,
      "window-id",
      vm.tart,
      vm.name,
      VM_DIR,
    ],
    { stdio: "pipe", timeout: 300_000 },
  );
  return {
    app: `${VM_DIR}/${basename(app)}`,
    finder: `${VM_DIR}/window-id`,
  };
}

/**
 * The VM's display scale. Tart from Homebrew, or the patched one without
 * TART_DISPLAY_PPI, starts it at 1× (README, "The Mac VM").
 */
function checkVmScale(vm: MacVm): void {
  let scale: string;
  try {
    scale = execFileSync(
      vm.tart,
      [
        "exec",
        vm.name,
        "osascript",
        "-l",
        "JavaScript",
        "-e",
        'ObjC.import("AppKit"); $.NSScreen.mainScreen.backingScaleFactor',
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 },
    ).trim();
  } catch (err) {
    throw new Error(`the Mac VM ${vm.name} didn't answer: ${firstLine(err)}`);
  }
  if (Number(scale) !== MAC_SCALE) {
    throw new Error(
      `the Mac VM ${vm.name} is at ${scale}×, not ${MAC_SCALE}×: start it with the patched Tart and TART_DISPLAY_PPI=220 (scripts/foreman/README.md, "The Mac VM")`,
    );
  }
}

function firstLine(err: unknown): string {
  const stderr = String((err as { stderr?: unknown }).stderr ?? "").trim();
  return (stderr || (err instanceof Error ? err.message : String(err))).split(
    "\n",
  )[0];
}

export interface MacWindow {
  id: string;
  /** In points. */
  width: number;
  height: number;
}

export function appPid(app: string): string | undefined {
  const result = spawnSync(
    ...onMac("pgrep", ["-nf", `${app}/Contents/MacOS/`]),
    {
      encoding: "utf8",
    },
  );
  return result.status === 0 ? result.stdout.trim() : undefined;
}

export function quitMacApp(app: string): void {
  spawnSync(...onMac("pkill", ["-f", `${app}/Contents/MacOS/`]), {
    stdio: "pipe",
  });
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
    ...onMac("open", [
      "-n",
      "-F",
      "-a",
      app,
      "--env",
      `TZ=${timeZone}`,
      "--args",
      ...args,
    ]),
    {
      stdio: "pipe",
      timeout: 60_000,
    },
  );
}

export function findMacWindow(
  finder: string,
  pid: string,
  anyLayer = false,
): MacWindow {
  const out = execFileSync(
    ...onMac(finder, [pid, ...(anyLayer ? ["any"] : [])]),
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
  return `screencapture failed: ${firstLine(err)}`;
}

/**
 * The window as a PNG at `dest`, without its shadow. In the VM, through its
 * own `screencapture -o` (the VM's image grants Screen Recording), the PNG
 * read back through `tart exec`. Here, through the capture helper when it's
 * installed, else `screencapture -o` (a local run on the owner's Mac, where
 * the terminal holds the permission).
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
  const vm = macVm();
  if (vm) {
    const shot = `${VM_DIR}/shot.png`;
    rmSync(out, { force: true });
    try {
      // The last shot's PNG goes first, so a capture that writes nothing
      // can't pass it off as this window.
      execFileSync(
        vm.tart,
        [
          "exec",
          vm.name,
          "sh",
          "-c",
          'rm -f "$2" && screencapture -x -o -l "$1" "$2"',
          "sh",
          windowId,
          shot,
        ],
        { stdio: "pipe", timeout: 60_000 },
      );
      writeFileSync(
        out,
        execFileSync(vm.tart, ["exec", vm.name, "cat", shot], {
          stdio: ["ignore", "pipe", "pipe"],
          maxBuffer: 64 * 1024 * 1024,
          timeout: 60_000,
        }),
      );
    } catch (err) {
      throw new Error(`screencapture in the Mac VM failed: ${firstLine(err)}`);
    }
    return;
  }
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
