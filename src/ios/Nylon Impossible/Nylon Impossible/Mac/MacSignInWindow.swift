//
//  MacSignInWindow.swift
//  Nylon Impossible
//
//  The sign-in window the popover's Sign in opens: `MacSignInView` in a small
//  window of its own, in the middle of the menu bar icon's screen and brought
//  to the front. It closes itself once you're signed in, or on Cancel. A plain
//  AppKit window rather than a SwiftUI `Window` scene, which would open at
//  launch.
//

#if os(macOS)
import AppKit
import ClerkKit
import SwiftUI

@MainActor
final class MacSignInWindow {
    private(set) var window: NSWindow?
    /// What the open window shows of a sign-in; a new window starts afresh.
    private(set) var progress = MacSignInView.Progress()
    /// Brings the app forward first; see `MacWindowOpening`.
    var activate: () -> Void = { NSApp.activate(ignoringOtherApps: true) }
    /// Where a new window opens; `MacServices` puts it in the middle of
    /// the menu bar icon's screen (`MenuBarController.center`).
    var place: (NSWindow) -> Void = { $0.center() }

    var isVisible: Bool { window?.isVisible ?? false }

    /// Show the window, in front, starting afresh unless it's already open.
    func show() {
        let window = isVisible ? self.window : makeWindow()
        self.window = window
        MacWindowOpening.open(activate: activate) {
            window?.makeKeyAndOrderFront(nil)
        }
    }

    func close() {
        window?.close()
    }

    private func makeWindow() -> NSWindow {
        progress = MacSignInView.Progress()
        let root = MacSignInView(progress: progress) { [weak self] in self?.close() }
            .environment(Clerk.shared)
            .environment(MacServices.shared.loginItem)
        let hosting = NSHostingController(rootView: root)
        let window = NSWindow(contentViewController: hosting)
        window.title = "Sign in"
        window.styleMask = [.titled, .closable]
        window.isReleasedWhenClosed = false
        // SwiftUI may not size the window until it's drawn, and it's centered
        // before that.
        window.setContentSize(hosting.view.fittingSize)
        place(window)
        return window
    }
}
#endif
