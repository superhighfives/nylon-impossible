//
//  QuickAddView.swift
//  Nylon Impossible
//
//  The Mac app: the popover the menu bar icon and the global hotkey open. A
//  helper, not a full app (the web board is the one full editor), so it stays
//  small: the composer — Return adds to Today and keeps the field focused for
//  the next one — over today's count and the next few todos for today, each
//  with its checkbox. "Today" here is `TodayDigest`, the same set the widget
//  shows. There's no switcher and no lists.
//
//  For now (#782) it only adds to Today, and what you type is the title as
//  typed: the composer has no chips (no list chips, no "Due Fri ×"), and a
//  `nylon://add` link that names another list still adds to Today. The
//  iPhone's composer keeps both; `Self.offersChips` brings them back here.
//
//  It works without the mouse. The field takes focus every time the popover
//  opens (the panel is reused, so `onAppear` only fires once). Return adds
//  and stays; Esc clears the field, then closes. ↓ goes into the list, where the
//  selected row has the board's fill and bar, and keys act on it
//  (`QuickAddRowCommand`): ↵ edits the title in place, ⇧↵ opens the todo on
//  the web, X marks it done (staying in the slot), O opens its link; ↑ from
//  the top row, Esc or N go back to the field. While you edit, ↵ saves and
//  Esc puts the old title back. Clicking a row's title edits it too.
//  Anything else about a todo happens on the web.
//
//  The header is the Nylon mark, "Today" and its count, and at the right a
//  link that opens the board on the web (⌘O from anywhere in the popover).
//  Signed out, it's the same, with "Nylon" for "Today". The footer is
//  Settings… and Quit Nylon, with Send feedback… (⇧⌘F) between them for an
//  admin (`MacFeedbackWindow`). Both rules run the full width.
//

#if os(macOS)
import AppKit
import SwiftData
import SwiftUI

struct QuickAddView: View {
    var onDismiss: () -> Void = {}
    /// Send feedback…; nil hides it (not an admin).
    var onFeedback: (() -> Void)?

    @Environment(\.modelContext) private var modelContext
    @Environment(\.screenRoute) private var screenRoute
    @Environment(\.openURL) var openURL
    @Environment(\.openSettings) private var openSettings
    @Environment(AuthService.self) private var authService
    @Environment(SyncService.self) private var syncService
    @Environment(FeedbackService.self) private var feedback: FeedbackService?
    @Query(sort: \TodoItem.createdAt, order: .reverse) var todos: [TodoItem]
    @Query(sort: \TodoListModel.position) private var lists: [TodoListModel]

    @State var actions = TodoActions()
    @State private var text = ""
    @State var focusRequested = true
    /// The keyboard's row in the list, by id; `cursorSlot` keeps its place
    /// when a done todo leaves.
    @State var cursorId: UUID?
    @State var cursorSlot = 0
    /// The row whose title is being edited in place.
    @State var editing: QuickAddTitleEdit?
    @FocusState var listFocused: Bool
    @AppStorage(QuickAddKeysHint.dismissedKey) var keysHintDismissed = false
    @FocusState var editorFocused: Bool

    /// How many of today's todos the list shows before "+N more".
    static let rowLimit = 5
    static let width: CGFloat = 380
    /// The composer's chips, off for now: it only adds to Today, as typed.
    static let offersChips = false

    private var userId: String? {
        screenRoute != nil ? "sample-user" : authService.userId
    }

    private var orderedLists: [TodoListModel] {
        lists.filter { !$0.isSystem || $0.systemKind != nil }.sorted { a, b in
            if a.isSystem != b.isSystem { return a.isSystem }
            if a.isSystem && b.isSystem { return a.systemSortIndex < b.systemSortIndex }
            return a.position < b.position
        }
    }

    private var todayList: TodoListModel? {
        orderedLists.first { $0.systemKind == .today }
    }

    private var today: [TodoItem] {
        Self.todayRows(todos, lists: lists, userId: userId, hidden: actions.pendingDeletes)
    }

    /// The popover's rows: today's.
    static func todayRows(
        _ todos: [TodoItem],
        lists: [TodoListModel],
        userId: String?,
        hidden: Set<UUID> = [],
        now: Date = Date()
    ) -> [TodoItem] {
        let todayId = lists.first { $0.systemKind == .today }?.id
        return TodayDigest.select(todos, todayListId: todayId, userId: userId, now: now)
            .filter { !hidden.contains($0.id) }
    }

    private var subtasksByParent: [UUID: [TodoItem]] {
        Dictionary(grouping: todos.filter { $0.parentId != nil && !$0.isSoftDeleted }) { $0.parentId ?? UUID() }
    }

    var body: some View {
        Group {
            if userId == nil {
                signedOut
            } else {
                content
            }
        }
        .frame(width: Self.width)
        // At its ideal height: the panel is sized from the content's
        // minimum, and the rows' padding would give way to it.
        .fixedSize(horizontal: false, vertical: true)
        .background(Theme.Colors.canvas)
        .environment(\.isWideLayout, true)
        // Its list is driven by keys, so the selected row has the bar.
        .environment(\.selectsByKeyboard, true)
        .task {
            actions.configure(context: modelContext) { syncService.syncAfterAction() }
            #if DEBUG
            if let screenRoute { actions.toasts.showForScreenshot(screenRoute) }
            // A draft that names a day, to show the field has no chips under
            // it. Typed once the field has focus, which selects whatever is
            // already in it, so the caret sits after the draft as if typed.
            if screenRoute == .composer {
                try? await Task.sleep(for: .seconds(1))
                text = "Call the dentist friday"
            }
            #endif
        }
        .onExitCommand(perform: onDismiss)
        // The panel is reused, so take the field every time it opens. A
        // `nylon://add` link has done its job by opening it: whichever list
        // it names, the todo goes to Today.
        .onReceive(NotificationCenter.default.publisher(for: NSWindow.didBecomeKeyNotification)) { note in
            guard note.object is QuickAddPanel else { return }
            backToField()
            _ = QuickActionService.shared.take()
            showFiled()
        }
    }

    private var content: some View {
        let all = today
        let shown = Array(all.prefix(Self.rowLimit))
        let subtasks = subtasksByParent
        let cursor = cursorRow(in: shown)
        return VStack(alignment: .leading, spacing: 0) {
            header(QuickAddHeaderItem.items(signedIn: true, count: all.count))
            Composer(
                text: $text,
                lists: orderedLists,
                currentListId: todayList?.id,
                chosenListId: .constant(nil),
                focusRequested: $focusRequested,
                onSubmit: add,
                style: .inline,
                onEscape: {
                    // Esc clears the field, then closes.
                    if text.isEmpty {
                        onDismiss()
                    } else {
                        text = ""
                        focusRequested = true
                    }
                },
                menuBarKeys: true,
                onDown: { intoList(shown) },
                offersChips: Self.offersChips
            )
            .padding(.horizontal, Theme.Space.s4)
            Hairline()
                .padding(.top, Theme.Space.s1)
            if shown.isEmpty {
                Text(EmptyCopy.today)
                    .textStyle(Theme.Fonts.Role.bodyWide)
                    .foregroundStyle(Theme.Colors.inkMuted)
                    .padding(.horizontal, Theme.Space.s4)
                    .padding(.vertical, Theme.Space.s4)
            } else {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(shown) { todo in
                        let isEditing = editing?.id == todo.id
                        TodoRow(
                            todo: todo,
                            subtasks: subtasks[todo.id] ?? [],
                            actions: actions,
                            isSelected: isEditing || (listFocused && cursor?.id == todo.id),
                            lists: orderedLists,
                            onOpen: { beginEditing(todo, in: shown) },
                            titleField: isEditing ? AnyView(titleField(todo)) : nil
                        )
                    }
                }
                .padding(.vertical, Theme.Space.s1)
                .focusable()
                .focused($listFocused)
                .focusEffectDisabled()
                .onKeyPress(phases: .down) { press in listKey(press, shown) }
                if all.count > shown.count {
                    Text("+\(all.count - shown.count) more in Nylon")
                        .textStyle(Theme.Fonts.Role.meta)
                        .foregroundStyle(Theme.Colors.inkMuted)
                        .padding(.horizontal, Theme.Space.s4 + Theme.Phone.checkbox + Theme.Space.s3 + 4)
                        .padding(.bottom, Theme.Space.s2)
                }
            }
            Hairline()
            if QuickAddKeysHint.shows(hasTodos: !shown.isEmpty, dismissed: keysHintDismissed) {
                keysHint
            }
            footer
        }
    }

    /// The row keys that aren't obvious, on their own line above the footer,
    /// with × to dismiss them. VoiceOver reads each row's actions instead.
    private var keysHint: some View {
        let text = QuickAddKeysHint.text(editing: editing != nil)
        return HStack(spacing: Theme.Space.s2) {
            Text(text ?? QuickAddKeysHint.keys)
                .lineLimit(1)
                .opacity(text == nil ? 0 : 1)
            Spacer()
            Button { keysHintDismissed = true } label: {
                Image(systemName: "xmark")
            }
            .buttonStyle(.borderless)
            .help("Hide these keys. ? brings them back.")
        }
        .textStyle(Theme.Fonts.Role.meta)
        .foregroundStyle(Theme.Colors.inkMuted)
        .padding(.horizontal, Theme.Space.s4)
        .padding(.top, Theme.Space.s2)
        .accessibilityHidden(true)
    }

    private var signedOut: some View {
        VStack(alignment: .leading, spacing: 0) {
            header(QuickAddHeaderItem.items(signedIn: false))
            VStack(alignment: .leading, spacing: Theme.Space.s3) {
                Text("Sign in to add todos from here.")
                    .textStyle(Theme.Fonts.Role.bodyWide)
                    .foregroundStyle(Theme.Colors.inkMuted)
                Button("Sign in") {
                    MacServices.shared.showSignIn()
                    onDismiss()
                }
            }
            .padding(.horizontal, Theme.Space.s4)
            .padding(.top, Theme.Space.s2)
            .padding(.bottom, Theme.Space.s4)
            Hairline()
            footer
        }
    }

    /// The composer's target is ignored: it has no chips to pick another.
    private func add(_: String?, _: Bool) {
        let draft = text
        text = ""
        let created = Self.add(draft, with: actions, lists: lists, userId: userId)
        guard !created.isEmpty else { return }
        // No "View": the popover shows only Today, so it would have to open a
        // browser (PRINCIPLES.md, principle 5's exception).
        actions.toasts.show(ToastCopy.added(count: created.count, listName: SystemListKind.today.nameInSentence), action: nil)
    }

    /// Add each line to Today, as typed: no due date from its words.
    @discardableResult
    static func add(_ draft: String, with actions: TodoActions, lists: [TodoListModel], userId: String?) -> [TodoItem] {
        let todayId = lists.first { $0.systemKind == .today }?.id
        return actions.add(draft: draft, to: todayId, parseDates: false, userId: userId)
    }
}
// MARK: - Footer

extension QuickAddView {
    private var footer: some View {
        HStack(spacing: Theme.Space.s4) {
            ForEach(QuickAddFooterItem.items(showsFeedback: onFeedback != nil), id: \.self) { item in
                if item == .quit { Spacer() }
                footerButton(item)
            }
        }
        .buttonStyle(.borderless)
        .textStyle(Theme.Fonts.Role.meta)
        .foregroundStyle(Theme.Colors.inkMuted)
        .padding(.horizontal, Theme.Space.s4)
        .padding(.vertical, Theme.Space.s2)
    }

    @ViewBuilder
    private func footerButton(_ item: QuickAddFooterItem) -> some View {
        switch item {
        case .settings:
            Button(item.title) {
                MacServices.shared.showSettings { openSettings() }
                onDismiss()
            }
        case .feedback:
            Button(item.title) { onFeedback?() }
                .keyboardShortcut(FeedbackService.shortcut.key, modifiers: FeedbackService.shortcut.modifiers)
        case .quit:
            Button(item.title) { NSApp.terminate(nil) }
                .keyboardShortcut("q")
        }
    }

    /// "Filed #N" once the feedback form has sent, as on the iPhone.
    private func showFiled() {
        guard let feedback, let filed = feedback.lastFiled else { return }
        feedback.lastFiled = nil
        actions.toasts.show("Filed #\(filed.issueNumber)", actionLabel: "View", action: {
            openURL(filed.issueUrl)
        })
    }
}

/// The popover's footer, in order: Quit Nylon sits on the right.
enum QuickAddFooterItem: Hashable {
    case settings, feedback, quit

    var title: String {
        switch self {
        case .settings: return "Settings…"
        case .feedback: return "Send feedback…"
        case .quit: return "Quit Nylon"
        }
    }

    /// Send feedback… is there only for an admin.
    static func items(showsFeedback: Bool) -> [QuickAddFooterItem] {
        showsFeedback ? [.settings, .feedback, .quit] : [.settings, .quit]
    }
}
#endif
