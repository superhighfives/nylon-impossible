//
//  TodoRow.swift
//  Nylon Impossible
//
//  A row carries information, not controls: the checkbox, the title (up to
//  three lines) and one meta line. Everything else — move, pin, delete — is in
//  the long-press menu `ListPage` attaches, and tapping the row opens the
//  detail sheet. There are no swipe actions: a horizontal swipe pages lists.
//
//  In the Mac's menu bar popover the same row takes the wide type scale,
//  tints under the pointer (no controls appear), and fills when it's the
//  selected row, with a bar inside the fill while moving with the keyboard.
//

import SwiftUI

struct TodoRow: View {
    let todo: TodoItem
    let subtasks: [TodoItem]
    let actions: TodoActions
    /// The popover's selection (Mac).
    var isSelected = false
    /// Every list in display order, for VoiceOver's Move actions.
    var lists: [TodoListModel] = []
    /// Today or This week, for the sweep that moves the todo on: the meta line
    /// ends with when ("Moves tonight", `SweepMove`), and in This week the
    /// title fades towards `inkMuted` as it gets close (`SweepFade`).
    /// Selection keeps both; the fill marks the selection.
    var sweepList: SweepMove.List?
    let onOpen: () -> Void
    /// The Mac popover: a field in the title's place while it's edited.
    var titleField: AnyView?

    @Environment(\.isWideLayout) private var isWide
    @Environment(\.selectsByKeyboard) private var selectsByKeyboard
    /// The user's time zone setting, which the sweep uses.
    @Environment(UserPreferencesService.self) private var preferences: UserPreferencesService?
    @State private var isHovering = false

    private var gutter: CGFloat { isWide ? Theme.Wide.gutter : Theme.Phone.gutter }
    /// How far the fill reaches past the content on each side.
    private var fillReach: CGFloat { isWide ? Theme.Wide.fillReach : 10 }

    var body: some View {
        // A sync can delete this todo a beat before the list drops it.
        if !todo.isGone {
            // Redrawn at each step of "Moves …", so it changes with the app
            // left open. Before the first step, an explicit schedule draws at
            // that step's future date, not now: without the `min`, a todo
            // just added to Today read "Moves in under 12 hours" (#1064).
            TimelineView(.explicit(moveSteps)) { context in
                row(now: min(context.date, Date()))
            }
        }
    }

    /// The user's zone, or the device's before preferences arrive. An
    /// unknown name is nil: the sweep never moves anything there.
    private var sweepTimeZone: TimeZone? {
        guard let preferences else { return .autoupdatingCurrent }
        return TimeZone(identifier: preferences.timezone)
    }

    private var moveSteps: [Date] {
        SweepMove.steps(sweepList, moveAt: Self.moveAt(todo, sweepList, sweepTimeZone), timeZone: sweepTimeZone)
    }

    /// When the sweep moves `todo` out of `sweepList`. Never a done todo.
    static func moveAt(_ todo: TodoItem, _ sweepList: SweepMove.List?, _ timeZone: TimeZone?) -> Date? {
        todo.isCompleted ? nil : SweepMove.moveAt(sweepList, listEnteredAt: todo.listEnteredAt, timeZone: timeZone)
    }

    /// The row's meta line at `now`, ending with "Moves …" in a time list.
    static func metaParts(
        for todo: TodoItem, subtasks: [TodoItem], sweepList: SweepMove.List?, timeZone: TimeZone?, now: Date
    ) -> [MetaPart] {
        let moveAt = moveAt(todo, sweepList, timeZone)
        return TodoMeta.parts(
            for: todo, subtasks: subtasks, now: now,
            moves: SweepMove.text(sweepList, moveAt: moveAt, now: now, timeZone: timeZone)
        )
    }

    @ViewBuilder private func row(now: Date) -> some View {
        let checked = actions.isChecked(todo)
        let parts = Self.metaParts(
            for: todo, subtasks: subtasks, sweepList: sweepList, timeZone: sweepTimeZone, now: now
        )

        HStack(alignment: .top, spacing: Theme.Space.s3) {
            Checkbox(isChecked: checked, label: checked ? "Mark not done" : "Mark done") {
                actions.toggleDone(todo)
            }
            // The 44pt target overhangs the 24pt box so the box itself lines
            // up with the title's first line and the row's leading gutter.
            .padding(.leading, -10)
            .padding(.trailing, -6)
            .padding(.vertical, -10)

            if let titleField {
                titleField
                    .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                titleButton(checked: checked, parts: parts)
            }
        }
        .padding(.vertical, Theme.Space.s3)
        .frame(minHeight: Theme.Space.rowMinHeight)
        .background { highlight }
        .padding(.horizontal, gutter)
        .onHover { isHovering = $0 }
        // VoiceOver hears one element per row — "title, meta, done or not"
        // — that opens on double-tap, with the checkbox and the long-press
        // menu as its actions (swipe up or down): Mark done, each Move,
        // Pin, Delete. A title being edited keeps its field.
        .accessibilityElement(children: titleField == nil ? .ignore : .contain)
        .accessibilityLabel(todo.title)
        .accessibilityValue(TodoRowAccessibility.value(parts: parts, isChecked: checked))
        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
        .accessibilityHint("Opens the todo")
        .accessibilityAction(.default, onOpen)
        .accessibilityActions {
            ForEach(TodoRowAccessibility.actions(for: todo, isChecked: checked, lists: lists)) { action in
                Button(action.name) { perform(action) }
            }
        }
        .opacity(actions.fading.contains(todo.id) ? 0 : 1)
        .sensoryFeedback(.impact(weight: .medium), trigger: checked) { _, isChecked in isChecked }
    }

    private func titleButton(checked: Bool, parts: [MetaPart]) -> some View {
        Button(action: onOpen) {
            VStack(alignment: .leading, spacing: Theme.Space.s1) {
                Text(todo.title)
                    .textStyle(isWide ? Theme.Fonts.Role.rowTitleWide : Theme.Fonts.Role.rowTitle, tracking: Theme.Tracking.rowTitle)
                    .foregroundStyle(titleColor(checked: checked))
                    .strikethrough(checked, color: Theme.Colors.inkMuted)
                    .lineLimit(3)
                    .multilineTextAlignment(.leading)
                    .animation(Theme.Motion.easeOutStrong(Theme.Motion.fast), value: checked)
                if !parts.isEmpty {
                    MetaLine(parts: parts)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func titleColor(checked: Bool) -> Color {
        if checked { return Theme.Colors.inkMuted }
        guard sweepList == .thisWeek else { return Theme.Colors.ink }
        return SweepFade.titleColor(SweepFade.amount(listEnteredAt: todo.listEnteredAt, now: Date()))
    }

    private func perform(_ action: TodoRowAccessibility.Action) {
        switch action {
        case .markDone, .markNotDone: actions.toggleDone(todo)
        case .move(let listId, _): actions.move(todo, toList: listId)
        case .pin, .unpin: actions.togglePin(todo)
        case .delete: actions.delete(todo)
        }
    }

    /// The popover's selection, and the row's only focus indicator: the soft
    /// fill, plus a bar inside its leading edge while moving with the
    /// keyboard. Hover tints lightly.
    private var highlight: some View {
        RoundedRectangle(cornerRadius: Theme.Radius.chip, style: .continuous)
            .fill(Theme.Colors.fill)
            .opacity(isSelected ? 1 : (isHovering ? 0.6 : 0))
            .overlay(alignment: .leading) {
                RowSelectionBar(isOn: isSelected && isWide && selectsByKeyboard)
            }
            .padding(.horizontal, -fillReach)
            .animation(Theme.Motion.easeOutStrong(Theme.Motion.fast), value: isHovering)
            .animation(Theme.Motion.easeOutStrong(Theme.Motion.fast), value: isSelected)
            .accessibilityHidden(true)
    }
}

/// On the popover's selected row while moving with the keyboard: the web
/// sidebar's bar (3pt, inset 6pt top and bottom), 2pt inside the fill's
/// leading edge. That leaves 3pt before the checkbox, so the two stay apart
/// when the box grows as it's checked. Overlaid on the fill, so nothing
/// shifts. Muted ink is 5:1 or more against the fill.
struct RowSelectionBar: View {
    let isOn: Bool

    var body: some View {
        Capsule()
            .fill(Theme.Colors.inkMuted)
            .frame(width: 3)
            .padding(.vertical, 6)
            .padding(.leading, 2)
            .opacity(isOn ? 1 : 0)
            .accessibilityHidden(true)
    }
}

/// "Pinned · Fri · ↻ Weekly · 1/4 · ▤ · visitlisboa.com" — only what's set.
/// Due today sits on a brand chip (`MetaPart.chip`), the only yellow on a
/// row. Overdue is red text, and everything else is plain muted text.
struct MetaLine: View {
    let parts: [MetaPart]

    /// The chip's 20pt height, grown with Dynamic Type alongside its text.
    @ScaledMetric(relativeTo: .caption) private var chipHeight = Theme.Chip.height

    var body: some View {
        FlowLayout(spacing: Theme.Space.s3, lineSpacing: Theme.Space.s1) {
            ForEach(Array(parts.enumerated()), id: \.offset) { _, part in
                if part.chip == .brand {
                    chip { item(part) }
                } else {
                    item(part)
                }
            }
        }
        .textStyle(Theme.Fonts.Role.meta)
        .foregroundStyle(Theme.Colors.inkMuted)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(TodoMeta.accessibilityText(parts))
    }

    @ViewBuilder
    private func item(_ part: MetaPart) -> some View {
        switch part {
        case .pinned:
            glyphed(Theme.Icon.pin, "Pinned")
        case .due(let text, let overdue, _):
            if overdue {
                glyphed(Theme.Icon.due, text)
                    .fontWeight(.medium)
                    .foregroundStyle(Theme.Colors.overdue)
                    .monospacedDigit()
            } else {
                // Due today's chip sets its own ink.
                glyphed(Theme.Icon.due, text)
                    .monospacedDigit()
            }
        case .repeats(let text):
            glyphed(Theme.Icon.repeat, text)
        case .subtasks(let done, let total):
            glyphed(Theme.Icon.subtasks, "\(done)/\(total)")
                .monospacedDigit()
        case .notes(let words):
            glyphed(Theme.Icon.notes, NoteLength.label(words))
                .monospacedDigit()
        case .link(let domain, let more):
            glyphed(Theme.Icon.link, more > 0 ? "\(domain) +\(more)" : domain)
                .lineLimit(1)
        case .moves(let text):
            glyphed(Theme.Icon.moves, text)
        }
    }

    /// Due today's chip: 12pt semibold `brandInk` on `brand`, 20pt high
    /// with the chip radius.
    private func chip(@ViewBuilder _ content: () -> some View) -> some View {
        content()
            .textStyle(Theme.Fonts.Role.metaChip)
            .foregroundStyle(Theme.Colors.brandInk)
            .padding(.horizontal, Theme.Chip.paddingX)
            .frame(minHeight: chipHeight)
            .background(
                Theme.Colors.brand,
                in: RoundedRectangle(cornerRadius: Theme.Radius.chip, style: .continuous)
            )
    }

    private func glyphed(_ symbol: String, _ text: String) -> some View {
        HStack(spacing: Theme.Space.s1) {
            Image(systemName: symbol).imageScale(.small)
            Text(text)
        }
    }
}
