//
//  MenuBarMenu.swift
//  Nylon Impossible
//
//  The menu a right click on the menu bar icon shows (`MenuBarController`):
//  the basic commands, without opening the popover. Sign out is only in
//  Settings otherwise, so its flow is here too, with the words Settings asks
//  in when changes haven't synced.
//

#if os(macOS)
import AppKit

/// The menu's items, in order.
enum MenuBarMenuItem: Hashable {
    case newTodo, settings, signOut, quit

    /// The items, grouped between dividers. Signed out, there's no Sign out;
    /// New todo stays, since the popover it opens offers Sign in.
    static func groups(signedIn: Bool) -> [[MenuBarMenuItem]] {
        [[.newTodo], signedIn ? [.settings, .signOut] : [.settings], [.quit]]
    }

    /// The popover's footer names Settings… and Quit Nylon.
    var title: String {
        switch self {
        case .newTodo: return "New todo"
        case .settings: return QuickAddFooterItem.settings.title
        case .signOut: return "Sign out"
        case .quit: return QuickAddFooterItem.quit.title
        }
    }

    /// The ⌘ key beside it, which works while the menu is open.
    var key: String {
        switch self {
        case .newTodo: return "n"
        case .settings: return ","
        case .signOut: return ""
        case .quit: return "q"
        }
    }

    /// Whether a click on the icon asks for the menu rather than the popover:
    /// a right click, or a Control-click, which is one everywhere on the Mac.
    static func opens(for type: NSEvent.EventType?, modifiers: NSEvent.ModifierFlags) -> Bool {
        type == .rightMouseUp || (type == .leftMouseUp && modifiers.contains(.control))
    }
}

/// Signing out from the icon's menu. Settings shares its words.
@MainActor
enum MacSignOut {
    static let unsyncedTitle = "Some changes haven’t synced"
    static let unsyncedMessage = "If you sign out now, they’re lost. Stay signed in, and they’ll sync when you’re back online."

    /// Send what's waiting, then sign out. If some of it couldn't be sent,
    /// `confirm` asks before it's lost.
    static func run(
        send: () async -> Bool,
        confirm: () async -> Bool,
        signOut: () async -> Void
    ) async {
        if await !send() {
            guard await confirm() else { return }
        }
        await signOut()
    }

    /// Settings' question, as an alert of its own: the menu has no window to
    /// show it in.
    static func confirmLosingChanges(activate: () -> Void) async -> Bool {
        activate()
        return await withCheckedContinuation { continuation in
            // From the run loop, not this task: a modal inside a main-actor
            // task holds up every other one until it's answered.
            RunLoop.main.perform(inModes: [.common]) {
                MainActor.assumeIsolated {
                    continuation.resume(returning: unsyncedAlert().runModal() == .alertFirstButtonReturn)
                }
            }
        }
    }

    static func unsyncedAlert() -> NSAlert {
        let alert = NSAlert()
        alert.messageText = unsyncedTitle
        alert.informativeText = unsyncedMessage
        let signOut = alert.addButton(withTitle: MenuBarMenuItem.signOut.title)
        signOut.hasDestructiveAction = true
        // The first button takes Return; losing changes shouldn't.
        signOut.keyEquivalent = ""
        alert.addButton(withTitle: "Cancel")
        return alert
    }
}
#endif
