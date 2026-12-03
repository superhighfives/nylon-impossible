//
//  QuickAddView+Footer.swift
//  Nylon Impossible
//
//  The popover's footer: icon buttons for Settings…, Keyboard shortcuts,
//  Send feedback… (admins only) and Quit Nylon, and the Keyboard shortcuts
//  list the keyboard button and ? open.
//

#if os(macOS)
import AppKit
import SwiftUI

extension QuickAddView {
    /// Icon buttons, each named by its tooltip: Quit Nylon on the right.
    var footer: some View {
        HStack(spacing: Theme.Space.s1) {
            ForEach(QuickAddFooterItem.items(showsFeedback: onFeedback != nil), id: \.self) { item in
                if item == .quit { Spacer() }
                footerButton(item)
            }
        }
        .padding(.horizontal, Theme.Space.s2)
        .padding(.vertical, Theme.Space.s1)
    }

    @ViewBuilder
    private func footerButton(_ item: QuickAddFooterItem) -> some View {
        switch item {
        case .settings:
            FooterIconButton(item: item) {
                MacServices.shared.showSettings { openSettings() }
                onDismiss()
            }
        case .shortcuts:
            FooterIconButton(item: item) { showsShortcuts.toggle() }
                .popover(isPresented: $showsShortcuts, arrowEdge: .bottom) { shortcuts }
        case .feedback:
            FooterIconButton(item: item) { onFeedback?() }
                .keyboardShortcut(FeedbackService.shortcut.key, modifiers: FeedbackService.shortcut.modifiers)
        case .quit:
            FooterIconButton(item: item) { NSApp.terminate(nil) }
                .keyboardShortcut("q")
        }
    }

    /// Every key the popover takes, as the web's Keyboard shortcuts dialog
    /// lists the board's.
    private var shortcuts: some View {
        VStack(alignment: .leading, spacing: Theme.Space.s2) {
            Text(QuickAddShortcuts.title)
                .textStyle(Theme.Fonts.Role.label)
                .foregroundStyle(Theme.Colors.inkMuted)
            Grid(alignment: .leading, horizontalSpacing: Theme.Space.s6, verticalSpacing: Theme.Space.s2) {
                ForEach(QuickAddShortcuts.entries, id: \.self) { entry in
                    GridRow {
                        Text(entry.label)
                            .foregroundStyle(Theme.Colors.ink)
                        HStack(spacing: Theme.Space.s1) {
                            ForEach(entry.keys, id: \.self, content: keycap)
                        }
                        .gridColumnAlignment(.trailing)
                    }
                }
            }
            .textStyle(Theme.Fonts.Role.meta)
        }
        .padding(Theme.Space.s4)
        // Solid, as the popover is: the system's material washes the keycaps
        // out in dark mode.
        .presentationBackground(Theme.Colors.canvas)
    }

    private func keycap(_ key: QuickAddShortcuts.Key) -> some View {
        Group {
            switch key {
            case let .symbol(name): Image(systemName: name).imageScale(.small)
            case let .text(text): Text(text)
            }
        }
        .textStyle(Theme.Fonts.Role.metaChip)
        .foregroundStyle(Theme.Colors.ink)
        .padding(.horizontal, Theme.Space.s1)
        .frame(minWidth: Theme.Chip.height, minHeight: Theme.Chip.height)
        .background(Theme.Colors.fill, in: RoundedRectangle(cornerRadius: Theme.Radius.chip))
        .overlay(RoundedRectangle(cornerRadius: Theme.Radius.chip).strokeBorder(Theme.Colors.hairline))
    }

    /// "Filed #N" once the feedback form has sent, as on the iPhone.
    func showFiled() {
        guard let feedback, let filed = feedback.lastFiled else { return }
        feedback.lastFiled = nil
        actions.toasts.show("Filed #\(filed.issueNumber)", actionLabel: "View", action: {
            openURL(filed.issueUrl)
        })
    }
}

/// The popover's footer, in order: Quit Nylon sits on the right.
enum QuickAddFooterItem: Hashable {
    case settings, shortcuts, feedback, quit

    /// Its tooltip and VoiceOver label.
    var title: String {
        switch self {
        case .settings: return "Settings…"
        case .shortcuts: return QuickAddShortcuts.title
        case .feedback: return "Send feedback…"
        case .quit: return "Quit Nylon"
        }
    }

    var symbol: String {
        switch self {
        case .settings: return Theme.Icon.settings
        case .shortcuts: return Theme.Icon.keyboard
        case .feedback: return Theme.Icon.feedback
        case .quit: return Theme.Icon.quit
        }
    }

    /// Send feedback… is there only for an admin.
    static func items(showsFeedback: Bool) -> [QuickAddFooterItem] {
        showsFeedback ? [.settings, .shortcuts, .feedback, .quit] : [.settings, .shortcuts, .quit]
    }
}

/// A footer button: its icon in a square that takes a soft fill on hover,
/// as a row does (`fill` at 60%).
private struct FooterIconButton: View {
    let item: QuickAddFooterItem
    let action: () -> Void
    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            Image(systemName: item.symbol)
                .textStyle(Theme.Fonts.Role.meta)
                .foregroundStyle(hovering ? Theme.Colors.ink : Theme.Colors.inkMuted)
                .frame(width: Theme.Space.s8, height: Theme.Space.s8)
                .background {
                    RoundedRectangle(cornerRadius: Theme.Radius.chip, style: .continuous)
                        .fill(Theme.Colors.fill)
                        .opacity(hovering ? 0.6 : 0)
                }
                .contentShape(Rectangle())
                .animation(Theme.Motion.easeOutStrong(Theme.Motion.fast), value: hovering)
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .help(item.title)
        .accessibilityLabel(item.title)
    }
}
#endif
