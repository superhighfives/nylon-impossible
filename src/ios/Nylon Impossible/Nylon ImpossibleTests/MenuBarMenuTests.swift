//
//  MenuBarMenuTests.swift
//  Nylon ImpossibleTests
//
//  The menu a right click on the menu bar icon shows: its items, the clicks
//  that open it, sent to the real icon, and Sign out's flow.
//

#if os(macOS)
import AppKit
import Testing
@testable import Nylon_Impossible

@Suite("Menu bar icon's menu")
@MainActor
struct MenuBarMenuTests {
    @Test("New todo, Settings…, Sign out and Quit Nylon, each with its own action")
    func items() throws {
        let menuBar = MacServices.shared.menuBar
        let menu = menuBar.makeMenu(signedIn: true)
        #expect(menu.items.map(\.title) == ["New todo", "", "Settings…", "Sign out", "", "Quit Nylon"])
        #expect(menu.items.map(\.keyEquivalent) == ["n", "", ",", "", "", "q"])
        let commands = menu.items.filter { !$0.isSeparatorItem }
        #expect(Set(commands.compactMap(\.action)).count == 4)
        for command in commands {
            #expect(command.target === menuBar)
            #expect(menuBar.responds(to: try #require(command.action)))
        }
    }

    @Test("Signed out, there's no Sign out")
    func signedOut() {
        let menu = MacServices.shared.menuBar.makeMenu(signedIn: false)
        #expect(menu.items.map(\.title) == ["New todo", "", "Settings…", "", "Quit Nylon"])
    }

    @Test("A right click or a Control-click opens it; a left click is the popover's")
    func clicks() {
        #expect(MenuBarMenuItem.opens(for: .rightMouseUp, modifiers: []))
        #expect(MenuBarMenuItem.opens(for: .leftMouseUp, modifiers: .control))
        #expect(!MenuBarMenuItem.opens(for: .leftMouseUp, modifiers: []))
        #expect(!MenuBarMenuItem.opens(for: nil, modifiers: []))
    }

    @Test("On the icon itself: right and Control-clicks show the menu, and a left click the popover")
    func clickingTheIcon() async throws {
        let menuBar = MacServices.shared.menuBar
        let button = try #require(menuBar.item?.button, "the test host has the menu bar icon")
        let window = try #require(button.window)
        menuBar.close()
        defer { menuBar.close() }

        var menus: [[String]] = []
        let tracking = NotificationCenter.default.addObserver(forName: NSMenu.didBeginTrackingNotification, object: nil, queue: nil) { note in
            nonisolated(unsafe) let menu = note.object as? NSMenu
            MainActor.assumeIsolated {
                menus.append(menu?.items.map(\.title) ?? [])
                // An open menu holds the main thread until it's dismissed.
                RunLoop.main.add(Timer(timeInterval: 0.2, repeats: false) { _ in
                    MainActor.assumeIsolated { menu?.cancelTracking() }
                }, forMode: .common)
            }
        }
        defer { NotificationCenter.default.removeObserver(tracking) }

        func event(_ type: NSEvent.EventType, _ modifiers: NSEvent.ModifierFlags) throws -> NSEvent {
            try #require(NSEvent.mouseEvent(
                with: type,
                location: button.convert(CGPoint(x: button.bounds.midX, y: button.bounds.midY), to: nil),
                modifierFlags: modifiers, timestamp: ProcessInfo.processInfo.systemUptime,
                windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1
            ))
        }
        /// Press and release on the icon; returns whether the popover is showing.
        func click(right: Bool = false, _ modifiers: NSEvent.ModifierFlags = []) async throws -> Bool {
            let down = try event(right ? .rightMouseDown : .leftMouseDown, modifiers)
            let up = try event(right ? .rightMouseUp : .leftMouseUp, modifiers)
            return await withCheckedContinuation { continuation in
                RunLoop.main.perform {
                    MainActor.assumeIsolated {
                        // Queued first: the button tracks until the release.
                        NSApp.postEvent(up, atStart: true)
                        if right { button.rightMouseDown(with: down) } else { button.mouseDown(with: down) }
                        continuation.resume(returning: menuBar.panel?.isVisible == true)
                    }
                }
            }
        }

        #expect(try await click(right: true) == false)
        #expect(menus.count == 1)
        #expect(menus.first?.first == "New todo")
        #expect(menus.first?.last == "Quit Nylon")

        #expect(try await click(.control) == false)
        #expect(menus.count == 2)

        #expect(try await click())
        #expect(menus.count == 2)
        // With the popover open, a right click swaps it for the menu.
        #expect(try await click(right: true) == false)
        #expect(menus.count == 3)
    }

    @Test("Sign out sends what's waiting, and asks only when some of it couldn't be sent")
    func signOut() async {
        func steps(sent: Bool, confirmed: Bool) async -> [String] {
            var steps: [String] = []
            await MacSignOut.run(
                send: { steps.append("send"); return sent },
                confirm: { steps.append("ask"); return confirmed },
                signOut: { steps.append("sign out") }
            )
            return steps
        }
        #expect(await steps(sent: true, confirmed: false) == ["send", "sign out"])
        #expect(await steps(sent: false, confirmed: false) == ["send", "ask"])
        #expect(await steps(sent: false, confirmed: true) == ["send", "ask", "sign out"])
    }

    @Test("The question is Settings' own, and Return doesn't lose the changes")
    func unsyncedAlert() {
        let alert = MacSignOut.unsyncedAlert()
        #expect(alert.messageText == "Some changes haven’t synced")
        #expect(alert.buttons.map(\.title) == ["Sign out", "Cancel"])
        #expect(alert.buttons.first?.keyEquivalent == "")
        #expect(alert.buttons.first?.hasDestructiveAction == true)
    }
}
#endif
