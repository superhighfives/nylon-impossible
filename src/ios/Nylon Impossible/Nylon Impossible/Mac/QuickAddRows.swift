//
//  QuickAddRows.swift
//  Nylon Impossible
//
//  The popover's rows, stacked with `space.1` between them. A view of its
//  own so the tests can measure the real margins and gap: hover and keyboard
//  focus can't be set from a unit test, but `isSelected` can.
//

#if os(macOS)
import SwiftUI

struct QuickAddRows: View {
    let todos: [TodoItem]
    var subtasks: [UUID: [TodoItem]] = [:]
    let actions: TodoActions
    var lists: [TodoListModel] = []
    let isSelected: (TodoItem) -> Bool
    var onOpen: (TodoItem) -> Void = { _ in }
    /// The field in a row's title's place while it's edited.
    var titleField: (TodoItem) -> AnyView? = { _ in nil }

    var body: some View {
        VStack(alignment: .leading, spacing: Theme.Wide.rowGap) {
            ForEach(todos) { todo in
                TodoRow(
                    todo: todo,
                    subtasks: subtasks[todo.id] ?? [],
                    actions: actions,
                    isSelected: isSelected(todo),
                    lists: lists,
                    sweepList: QuickAddView.sweepList,
                    onOpen: { onOpen(todo) },
                    titleField: titleField(todo)
                )
            }
        }
        .padding(.vertical, Theme.Space.s1)
    }
}
#endif
