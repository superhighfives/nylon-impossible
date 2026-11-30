// Nylon Capture: the one program on the Mac mini that holds Screen Recording
// (#875). It writes one window as a PNG, without its shadow, and exits.
//
//   NylonCapture <window-number> <output.png>
//   NylonCapture --check <report-file>
//
// It's started with `open -W -n -g`, never as a child of a shell: macOS
// checks the permission against a process's "responsible" parent, and
// launched by LaunchServices the helper is its own. So the report is a file,
// not stdout or the exit status, which `open` doesn't pass back: on failure,
// <output.png>.error holds one line, "no-permission", "no-window" or another
// reason. --check writes "ok" or "no-permission" to the report file.
//
// Nothing else: no network, no other windows, no UI (LSBackgroundOnly).

import AppKit
import CoreGraphics
import Foundation
import ImageIO
import ScreenCaptureKit

func report(_ path: String, _ line: String) -> Never {
  try? (line + "\n").write(toFile: path, atomically: true, encoding: .utf8)
  exit(line == "ok" ? 0 : 1)
}

// ScreenCaptureKit needs a window server connection, and AppKit opens it.
// Without one, SCContentFilter aborts in SkyLight (SLSGetDisplaysWithRect).
_ = NSApplication.shared

let args = CommandLine.arguments
guard args.count == 3 else {
  FileHandle.standardError.write(Data("usage: NylonCapture <window-number> <output.png> | --check <report-file>\n".utf8))
  exit(64)
}

if args[1] == "--check" {
  report(args[2], CGPreflightScreenCaptureAccess() ? "ok" : "no-permission")
}

let output = args[2]
let errorFile = output + ".error"
guard let windowID = CGWindowID(args[1]) else { report(errorFile, "not a window number: \(args[1])") }
// `open -W` gives up after 60s (captureMacWindow) but leaves the helper
// running, so it gives up first itself, rather than linger beside the next.
DispatchQueue.global().asyncAfter(deadline: .now() + 45) { report(errorFile, "timed out") }
// Without the permission, ScreenCaptureKit would put up a prompt nobody's
// there to answer.
guard CGPreflightScreenCaptureAccess() else { report(errorFile, "no-permission") }

do {
  let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
  guard let window = content.windows.first(where: { $0.windowID == windowID }) else { report(errorFile, "no-window") }
  let filter = SCContentFilter(desktopIndependentWindow: window)
  let config = SCStreamConfiguration()
  let scale = CGFloat(filter.pointPixelScale)
  config.width = Int((filter.contentRect.width * scale).rounded())
  config.height = Int((filter.contentRect.height * scale).rounded())
  config.captureResolution = .best
  config.ignoreShadowsSingleWindow = true // like `screencapture -o`
  config.showsCursor = false
  let image: CGImage = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
  let url = URL(fileURLWithPath: output)
  guard let dest = CGImageDestinationCreateWithURL(url as CFURL, "public.png" as CFString, 1, nil) else {
    report(errorFile, "couldn't create \(output)")
  }
  CGImageDestinationAddImage(dest, image, nil)
  guard CGImageDestinationFinalize(dest) else { report(errorFile, "couldn't write \(output)") }
  exit(0)
} catch {
  // A permission the system withdrew mid-run reads as a declined stream.
  let text = "\(error)"
  report(errorFile, text.contains("declined") || text.contains("TCC") ? "no-permission" : text.replacingOccurrences(of: "\n", with: " "))
}
