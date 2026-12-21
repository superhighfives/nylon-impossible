//
//  MenuBarMenuTests.swift
//  Nylon ImpossibleTests
//
//  The menu a right click on the menu bar icon shows: its items, the clicks
//  that open it, and Sign out's flow.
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

    /// Not by clicking it: an open menu runs its own event loop, and in the
    /// test host the other tests carry on inside it, which crashed the host.
    @Test("The icon reports right clicks as well as left ones, to the menu bar controller")
    func iconReportsBothClicks() throws {
        let menuBar = MacServices.shared.menuBar
        let item = try #require(menuBar.item, "the test host has the menu bar icon")
        let button = try #require(item.button)
        #expect(button.target === menuBar)
        #expect(menuBar.responds(to: try #require(button.action)))
        // Setting the mask is the only way to read it.
        let clicks: NSEvent.EventTypeMask = [.leftMouseUp, .rightMouseUp]
        #expect(button.sendAction(on: clicks) == Int(clicks.rawValue))
        // With a menu of its own, a left click would open that instead.
        #expect(item.menu == nil)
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
