//
//  TodoDetailSheet.swift
//  Nylon Impossible
//
//  The detail sheet, in the spec's order: the title in Archivo (the largest
//  text on screen, edited in place), a chip row (List, Due, Repeat, Pin),
//  Notes, Subtasks, Links, and a footer with Delete and the dates.
//
//  Every edit saves as it's made. There's no Save or Cancel: closing the sheet
//  is the only way to finish, and there's nothing left to save when you do.
//  Typing writes to the store at once and syncs once you pause.
//

import SwiftData
import SwiftUI

struct TodoDetailSheet: View {
    @Bindable var todo: TodoItem
    let actions: TodoActions
    /// Every list in display order.
    let lists: [TodoListModel]
    let apiService: APIService?
    let userId: String?

    @Environment(\.dismiss) var dismiss
    @Environment(\.modelContext) var modelContext
    @Query var everyTodo: [TodoItem]

    @State var title: String
    @State var notes: String
    @State var newSubtask = ""
    @State var newLink = ""
    /// "That doesn't look like a link." under the field.
    @State var linkInvalid = false
    @State var showsDatePicker = false
    @State var urls: [APITodoUrl]
    @State var pendingSync: Task<Void, Never>?
    @FocusState var focus: Field?
    /// The notes are the plain-text editor rather than drawn as Markdown.
    @State var editingNotes = false
    /// When a link in the drawn notes last opened, so its tap doesn't edit.
    @State var linkOpenedAt: Date?
    /// Whether this edit of the notes has toasted their limit yet.
    @State var notesWarning = NotesLimit.Warning()
    /// The drawn notes' blocks, parsed once per change rather than per draw.
    @State var notesBlocks = NotesMarkdown.Cache()
    @Environment(\.openURL) var openURL
    @Environment(\.screenRoute) var screenRoute
    #if os(iOS)
    /// Only moved by the `notesmax` screenshot route.
    @State var scrollPosition = ScrollPosition()
    #endif

    /// `notesShown` is the drawn notes, with the keyboard on them.
    enum Field { case title, notes, notesShown, subtask, link }

    init(
        todo: TodoItem,
        actions: TodoActions,
        lists: [TodoListModel],
        apiService: APIService?,
        userId: String?
    ) {
        self.todo = todo
        self.actions = actions
        self.lists = lists
        self.apiService = apiService
        self.userId = userId
        _title = State(initialValue: todo.title)
        _notes = State(initialValue: todo.itemNotes ?? "")
        let todoId = todo.id.uuidString.lowercased()
        _urls = State(initialValue: todo.urls
            .sorted { $0.position < $1.position }
            .map { APITodoUrl(from: $0, todoId: todoId) })
    }

    var subtasks: [TodoItem] {
        everyTodo
            .filter { $0.parentId == todo.id && !$0.isSoftDeleted }
            .sorted { a, b in
                if a.isCompleted != b.isCompleted { return !a.isCompleted }
                return a.position < b.position
            }
    }

    var list: TodoListModel? {
        lists.first { $0.id.lowercased() == todo.listKey?.lowercased() }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                // The sheet closes with the drag indicator or a swipe down,
                // so it has no ×.
                Spacer().frame(height: Theme.Space.s10)
                titleField
                chips
                if showsDatePicker { datePicker }
                Hairline().padding(.top, 22).padding(.bottom, Theme.Space.s4)
                notesField
                if todo.recurrence == nil { subtasksSection }
                linksSection
                Hairline().padding(.top, 22).padding(.bottom, Theme.Space.s1)
                footer
            }
            .padding(.horizontal, Theme.Phone.gutter)
            .padding(.bottom, Theme.Space.s12)
        }
        #if os(iOS)
        .scrollPosition($scrollPosition)
        #endif
        .scrollDismissesKeyboard(.interactively)
        .background(Theme.Colors.canvas)
        // The sheet covers the app's toast, so it shows its own, as the
        // account sheet does.
        .overlay(alignment: .bottom) {
            ToastView(toasts: actions.toasts)
                .padding(.bottom, Theme.Space.s4)
        }
        .toastMagicTap(actions.toasts)
        .task { await loadUrls() }
        #if DEBUG
        .onAppear {
            // The code note, being edited.
            if screenRoute == .notescodeedit {
                editNotes()
                return
            }
            // The notes at their limit, being edited, with the toast up.
            guard screenRoute == .notesmax else { return }
            editNotes()
            actions.toasts.showNotesLimitForScreenshot()
            // Back up to the label's line, which the field scrolls past to
            // show the cursor at the end of the notes, again once the
            // keyboard is up.
            #if os(iOS)
            Task { @MainActor in
                for wait in [600, 900, 1500] {
                    try? await Task.sleep(for: .milliseconds(wait))
                    scrollPosition.scrollTo(edge: .top)
                }
            }
            #endif
        }
        #endif
        .onDisappear(perform: flushEdits)
    }

    func close() {
        dismiss()
    }

    // MARK: - Title

    var titleField: some View {
        TextField("Title", text: $title, axis: .vertical)
            .textStyle(
                Theme.Fonts.Role.sheetTitle,
                tracking: Theme.Tracking.sheetTitle
            )
            .foregroundStyle(Theme.Colors.ink)
            .focused($focus, equals: .title)
            .submitLabel(.done)
            .padding(.bottom, Theme.Space.s4)
            .onChange(of: title) { _, newValue in
                // Return finishes the title rather than starting a new line.
                if newValue.contains(where: \.isNewline) {
                    title = newValue.filter { !$0.isNewline }
                    focus = nil
                    return
                }
                let trimmed = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !trimmed.isEmpty, trimmed != todo.title else { return }
                todo.title = trimmed
                todo.markModified()
                scheduleSync()
            }
            .onChange(of: focus) { _, newFocus in
                // Leaving the title empty puts the last real one back.
                if newFocus != .title, title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    title = todo.title
                }
            }
            .accessibilityLabel("Title")
    }

    // MARK: - Chips

    var chips: some View {
        FlowLayout(spacing: Theme.Space.s2) {
            listChip
            dueChip
            if subtasks.isEmpty { repeatChip }
            ChipButton(
                text: todo.pinned ? "Pinned" : "Pin",
                systemImage: "pin",
                isOn: todo.pinned
            ) {
                actions.togglePin(todo)
            }
            .accessibilityLabel(todo.pinned ? "Unpin" : "Pin to top")
        }
    }

    var listChip: some View {
        Menu {
            listMenuItems
        } label: {
            ChipLabel(text: list?.name ?? "List", systemImage: "list.bullet", isOn: true, opensMenu: true)
                .frame(minHeight: Theme.Space.rowMinHeight)
        }
        .accessibilityLabel("List, \(list?.name ?? "none")")
    }

    var dueChip: some View {
        let label = todo.dueDate.map { DueLabel.text(for: $0) }
        let text = todo.dueDate.map { DueLabel.detail(for: $0) }
        return Menu {
            dueMenuItems
        } label: {
            ChipLabel(
                text: text ?? "Due",
                systemImage: Theme.Icon.due,
                isOn: label != nil,
                tint: label?.overdue == true ? Theme.Colors.overdue : nil,
                opensMenu: true
            )
            .frame(minHeight: Theme.Space.rowMinHeight)
        }
        // Spoken as it reads: "Due tomorrow", "3 days overdue".
        .accessibilityLabel(text ?? "Due, none")
    }

    var repeatChip: some View {
        Menu {
            repeatMenuItems
        } label: {
            ChipLabel(
                text: todo.recurrence.map { RepeatLabel.text($0.frequency) } ?? "Repeat",
                systemImage: Theme.Icon.repeat,
                isOn: todo.recurrence != nil,
                opensMenu: true
            )
            .frame(minHeight: Theme.Space.rowMinHeight)
        }
        .accessibilityLabel(todo.recurrence.map { "Repeat, \(RepeatLabel.text($0.frequency))" } ?? "Repeat, off")
    }

    var datePicker: some View {
        DatePicker(
            "Due",
            selection: Binding(
                get: { todo.dueDate.map { DueDay.localDate($0) } ?? Date() },
                set: { setDue(DueDay.fromLocal($0)) }
            ),
            displayedComponents: .date
        )
        .datePickerStyle(.graphical)
        .tint(Theme.Colors.ink)
        .labelsHidden()
        .padding(.top, Theme.Space.s2)
        .transition(.opacity)
    }
}

extension TodoDetailSheet {
    // The menus behind List, Due and Repeat.

    @ViewBuilder
    var listMenuItems: some View {
        ForEach(lists) { option in
            Button {
                actions.move(todo, toList: option.id, announce: false)
            } label: {
                if option.id == list?.id {
                    Label(option.name, systemImage: Theme.Icon.done)
                } else {
                    Text(option.name)
                }
            }
        }
    }

    @ViewBuilder
    var dueMenuItems: some View {
        DueMenuItems(
            hasDue: todo.dueDate != nil,
            showsDatePicker: showsDatePicker,
            set: { setDue($0) },
            pickDate: {
                withAnimation(Theme.Motion.easeOutStrong(Theme.Motion.base)) { showsDatePicker.toggle() }
            }
        )
    }

    @ViewBuilder
    var repeatMenuItems: some View {
        ForEach(RecurrenceFrequency.allCases, id: \.self) { frequency in
            Button {
                setRepeat(frequency)
            } label: {
                if todo.recurrence?.frequency == frequency {
                    Label(RepeatLabel.text(frequency), systemImage: Theme.Icon.done)
                } else {
                    Text(RepeatLabel.text(frequency))
                }
            }
        }
        if todo.recurrence != nil {
            Divider()
            Button("Don’t repeat", role: .destructive) { setRepeat(nil) }
        }
    }
}
