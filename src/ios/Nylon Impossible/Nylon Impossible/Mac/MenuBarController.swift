//
//  MenuBarController.swift
//  Nylon Impossible
//
//  The menu bar icon, as a plain `NSStatusItem`, and the popover it opens
//  under itself: quick add over today's todos, which is the whole Mac app.
//  The icon is always there, since it's the only way in; the global hotkey
//  opens the same popover. A right click shows the basic commands instead
//  (`MenuBarMenuItem`).
//
//  This used to be a SwiftUI `MenuBarExtra`. That re-applies its label image
//  to the status button on every scene update — and the old board window
//  updated the scenes many times a second — and each `setImage:` asks the status bar
//  window for another constraints pass. That window allows about as many
//  passes as it has views (six), so a busy board ran it out and AppKit threw
//  "more Update Constraints in Window passes than there are views in the
//  window", killing the app (Sentry NYLON-IMPOSSIBLE-APPLE-F). Setting the
//  image once, here, takes the status bar out of SwiftUI's update loop.
//

#if os(macOS)
import AppKit
import SwiftUI

@MainActor
final class MenuBarController: NSObject, NSWindowDelegate {
    private unowned let services: MacServices
    private(set) var item: NSStatusItem?
    private var panel: QuickAddPanel?

    init(services: MacServices) {
        self.services = services
    }

    /// Put the icon in the menu bar. Called once, at launch.
    func start() {
        guard item == nil else { return }
        item = makeItem()
    }

    private func makeItem() -> NSStatusItem {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let button = item.button {
            let image = NSImage(named: "MenuBarIcon")
            image?.isTemplate = true
            button.image = image
            button.setAccessibilityLabel("Nylon")
            button.target = self
            button.action = #selector(clicked)
            // The status button tracks a right click too, and acts on release.
            button.sendAction(on: [.leftMouseUp, .rightMouseUp])
        }
        return item
    }

    @objc private func clicked() {
        let event = NSApp.currentEvent
        if MenuBarMenuItem.opens(for: event?.type, modifiers: event?.modifierFlags ?? []) {
            showMenu()
        } else {
            toggle()
        }
    }

    /// The menu, under the icon. The status item only has it while it's
    /// open: with `menu` set, a left click would open it too.
    private func showMenu() {
        close()
        item?.menu = makeMenu(signedIn: services.authService.isSignedIn)
        item?.button?.performClick(nil)
        item?.menu = nil
    }

    func makeMenu(signedIn: Bool) -> NSMenu {
        let menu = NSMenu()
        for group in MenuBarMenuItem.groups(signedIn: signedIn) {
            if menu.numberOfItems > 0 { menu.addItem(.separator()) }
            for entry in group {
                let menuItem = NSMenuItem(title: entry.title, action: action(for: entry), keyEquivalent: entry.key)
                menuItem.target = self
                menu.addItem(menuItem)
            }
        }
        return menu
    }

    private func action(for entry: MenuBarMenuItem) -> Selector {
        switch entry {
        case .newTodo: return #selector(newTodo)
        case .settings: return #selector(openSettings)
        case .signOut: return #selector(signOut)
        case .quit: return #selector(quit)
        }
    }

    /// The popover takes the field whenever it opens.
    @objc private func newTodo() { show() }

    @objc private func openSettings() {
        services.showSettings { EnvironmentValues().openSettings() }
    }

    @objc private func signOut() { services.signOut() }

    @objc private func quit() { NSApp.terminate(nil) }

    func toggle() {
        if panel?.isVisible == true {
            close()
        } else {
            show()
        }
    }

    func show() {
        guard let anchor else { return }
        let panel = panel ?? makePanel()
        self.panel = panel
        item?.button?.highlight(true)
        panel.setFrameOrigin(MacWindowPlacement.origin(for: panel.frame.size, under: anchor.icon, in: anchor.screen))
        panel.makeKeyAndOrderFront(nil)
    }

    /// Put `window` where the popover opens, under the icon. Without an icon
    /// (a screenshot run, a test), in the middle of the screen.
    func place(_ window: NSWindow) {
        guard let anchor else {
            window.center()
            return
        }
        window.setFrameOrigin(MacWindowPlacement.origin(for: window.frame.size, under: anchor.icon, in: anchor.screen))
    }

    /// Put `window` in the middle of the icon's screen.
    func center(_ window: NSWindow) {
        guard let screen = anchor?.screen else {
            window.center()
            return
        }
        window.setFrameOrigin(MacWindowPlacement.origin(for: window.frame.size, centeredIn: screen))
    }

    /// The icon's frame on screen, and its screen's visible frame.
    var anchor: (icon: CGRect, screen: CGRect?)? {
        guard let button = item?.button, let buttonWindow = button.window else { return nil }
        let icon = buttonWindow.convertToScreen(button.convert(button.bounds, to: nil))
        return (icon, buttonWindow.screen?.visibleFrame)
    }

    func close() {
        panel?.orderOut(nil)
        item?.button?.highlight(false)
    }

    /// Send feedback…: snapshot the popover as it is, close it, open the form.
    func sendFeedback() {
        MacFeedbackHandoff.send(
            snapshot: { MacFeedbackSnapshot.of(panel) },
            close: close,
            open: services.showFeedback
        )
    }

    func windowDidResignKey(_ notification: Notification) {
        // A click on the icon itself resigns key first; leave that to toggle(),
        // or it would close here and reopen there.
        if let event = NSApp.currentEvent, event.window === item?.button?.window { return }
        close()
    }

    private func makePanel() -> QuickAddPanel {
        let root = MacMenuBarRoot(
            onDismiss: { [weak self] in self?.close() },
            onFeedback: { [weak self] in self?.sendFeedback() }
        )
        let panel = QuickAddPanel.make(content: NSHostingView(rootView: root))
        panel.isMovableByWindowBackground = false
        panel.delegate = self
        panel.setAccessibilityTitle("Nylon")
        return panel
    }
}

/// Where the popover opens, and the windows it opens, all on the icon's
/// screen. Send feedback… opens under the menu bar icon: in the middle of the
/// screen, it looked unrelated to the menu bar it came from (#788). Settings
/// and Sign in open in the middle, as the owner asked (#1026, #1029).
enum MacWindowPlacement {
    /// The gap between the menu bar and what opens under it.
    static let gap: CGFloat = 4
    /// How far in from the screen's edges it stays.
    static let margin: CGFloat = 8

    /// The origin of a window of `size` centred under `icon`, both in screen
    /// coordinates, kept inside `screen` (the visible frame) when there is one.
    static func origin(for size: CGSize, under icon: CGRect, in screen: CGRect?) -> CGPoint {
        var origin = CGPoint(x: icon.midX - size.width / 2, y: icon.minY - size.height - gap)
        if let screen {
            origin.x = min(max(origin.x, screen.minX + margin), screen.maxX - size.width - margin)
            origin.y = max(origin.y, screen.minY + margin)
        }
        return origin
    }

    /// The origin of a window of `size` in the middle of `screen` (the visible
    /// frame), on whole points. One taller than the screen keeps its title bar
    /// on it, and runs off the bottom.
    static func origin(for size: CGSize, centeredIn screen: CGRect) -> CGPoint {
        CGPoint(
            x: (screen.midX - size.width / 2).rounded(),
            y: min((screen.midY - size.height / 2).rounded(), screen.maxY - size.height)
        )
    }
}
#endif
