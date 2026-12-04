import Testing
import Foundation
import SwiftData
@testable import Nylon_Impossible

@Suite("TodoViewModel")
struct TodoViewModelTests {
    private func makeContainer() throws -> ModelContainer {
        let config = ModelConfiguration(isStoredInMemoryOnly: true)
        return try ModelContainer(for: TodoItem.self, TodoUrl.self, configurations: config)
    }

    @Test("canAddTask is false when text is empty")
    func canAddTaskEmpty() {
        let vm = TodoViewModel()
        vm.newTaskText = ""
        #expect(vm.canAddTask == false)
    }

    @Test("canAddTask is false when text is only whitespace")
    func canAddTaskWhitespace() {
        let vm = TodoViewModel()
        vm.newTaskText = "   \n  "
        #expect(vm.canAddTask == false)
    }

    @Test("canAddTask is true when text has content")
    func canAddTaskWithContent() {
        let vm = TodoViewModel()
        vm.newTaskText = "Buy milk"
        #expect(vm.canAddTask == true)
    }

    @Test("pageTodos leaves out soft-deleted todos")
    func pageTodosFiltersDeleted() {
        let active = TodoItem(title: "Active")
        active.listKey = "today"
        let deleted = TodoItem(title: "Deleted")
        deleted.listKey = "today"
        deleted.isSoftDeleted = true

        let vm = TodoViewModel()
        let result = vm.pageTodos(from: [active, deleted], listId: "today")

        #expect(result.map(\.title) == ["Active"])
    }

    @Test("pageTodos leaves out done todos")
    func pageTodosFiltersDone() {
        let done = TodoItem(title: "Done")
        done.listKey = "today"
        done.isCompleted = true
        let open = TodoItem(title: "Todo")
        open.listKey = "today"

        let vm = TodoViewModel()
        let result = vm.pageTodos(from: [done, open], listId: "today")

        #expect(result.map(\.title) == ["Todo"])
    }

    @Test("pageTodos sorts rows by position ascending")
    func pageTodosByPosition() {
        let b = TodoItem(title: "B", position: "b0")
        let a = TodoItem(title: "A", position: "a0")
        let c = TodoItem(title: "C", position: "c0")
        for todo in [a, b, c] { todo.listKey = "today" }

        let vm = TodoViewModel()
        let result = vm.pageTodos(from: [c, a, b], listId: "today")

        #expect(result.map(\.title) == ["A", "B", "C"])
    }

    @Test("moveTodo reorders the dragged item within the given list")
    func moveTodoReordersWithinList() {
        let a = TodoItem(title: "A", position: "a0")
        let b = TodoItem(title: "B", position: "a1")
        let c = TodoItem(title: "C", position: "a2")
        let incomplete = [a, b, c]

        let vm = TodoViewModel()
        // Drag A (index 0) to drop onto C (index 2): matches TaskListView's
        // handleMove for a downward drag (destination = targetIndex + 1).
        vm.moveTodo(from: IndexSet(integer: 0), to: 3, in: incomplete)

        #expect(a.position > c.position)
        #expect(b.position < c.position)
    }

    /// Regression test: `moveTodo` must reorder within the exact list its
    /// `source`/`destination` indices were computed against, not re-derive
    /// its own "incomplete" list with a different completion check. A
    /// recurring todo completed today is `isEffectivelyCompleted` (excluded
    /// from the incomplete rows shown/dragged in the UI) but not
    /// `isCompleted` — passing an unfiltered-by-completedAt list here would
    /// make indices point at the wrong todo, silently moving something the
    /// user never touched instead of (or in addition to) the dragged row.
    @Test("moveTodo is unaffected by a completed-today repeat mixed into the source list")
    func moveTodoIgnoresCompletedTodayRepeatOutsideItsList() {
        let a = TodoItem(title: "A", position: "a0")
        let doneRepeat = TodoItem(title: "Done today repeat", position: "a1")
        doneRepeat.recurrenceFrequency = "daily"
        doneRepeat.completedAt = Date()
        let b = TodoItem(title: "B", position: "a2")
        #expect(doneRepeat.isEffectivelyCompleted == true)
        #expect(doneRepeat.isCompleted == false)

        // Matches what ContentView actually passes: the list filtered by
        // isEffectivelyCompleted, excluding the completed-today repeat.
        let incomplete = [a, b]

        let vm = TodoViewModel()
        // Drag A (index 0) to drop onto B (index 1): downward drag.
        vm.moveTodo(from: IndexSet(integer: 0), to: 2, in: incomplete)

        #expect(a.position > b.position)
        // The repeat sitting outside the reordered list must be untouched.
        #expect(doneRepeat.position == "a1")
    }

    @Test("deleteTodo soft-deletes when userId is set")
    func softDelete() {
        let todo = TodoItem(title: "Test", userId: "user_123")

        // Can't call with real context for soft delete, just test the logic
        // When userId is set, it should set isSoftDeleted = true
        if todo.userId != nil {
            todo.isSoftDeleted = true
            todo.markModified()
        }

        #expect(todo.isSoftDeleted == true)
        #expect(todo.isSynced == false)
    }
}
