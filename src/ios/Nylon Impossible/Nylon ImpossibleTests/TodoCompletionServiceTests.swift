import Testing
import Foundation
@testable import Nylon_Impossible

@Suite("TodoCompletionService")
struct TodoCompletionServiceTests {
    @Test("toggle flips isCompleted")
    @MainActor
    func toggleFlipsCompleted() {
        let todo = TodoItem(title: "Test")
        #expect(todo.isCompleted == false)

        TodoCompletionService.toggle(todo, allTodos: [todo])
        #expect(todo.isCompleted == true)

        TodoCompletionService.toggle(todo, allTodos: [todo])
        #expect(todo.isCompleted == false)
    }

    @Test("toggle calls markModified")
    @MainActor
    func toggleMarksModified() {
        let todo = TodoItem(title: "Test")
        todo.isSynced = true

        TodoCompletionService.toggle(todo, allTodos: [todo])

        #expect(todo.isSynced == false)
    }

    @Test("toggle unchecking moves to end of its list's incomplete todos")
    @MainActor
    func toggleUncheckedMovesToEnd() {
        let first = TodoItem(title: "First", position: "a0")
        let second = TodoItem(title: "Second", position: "a1")
        let todo = TodoItem(title: "Test", position: "a0V")
        for item in [first, second, todo] { item.listKey = "today" }
        todo.isCompleted = true

        TodoCompletionService.toggle(todo, allTodos: [first, second, todo])

        #expect(todo.isCompleted == false)
        #expect(todo.position > second.position)
    }

    @Test("unchecking a repeat checked late puts back the due date it had")
    @MainActor
    func uncheckRestoresSavedDueDate() {
        let todo = TodoItem(title: "Water plants")
        let due = DueDay.fromLocal(Date().addingTimeInterval(-3 * 86_400))
        todo.dueDate = due
        todo.recurrence = Recurrence(frequency: .daily)

        TodoCompletionService.toggle(todo, allTodos: [todo])
        #expect(todo.dueDate != due)
        #expect(todo.isEffectivelyCompleted)

        TodoCompletionService.toggle(todo, allTodos: [todo])
        #expect(todo.dueDate == due)
        #expect(todo.completedAt == nil)
        #expect(todo.dueDateBeforeCompletion == nil)
    }

    @Test("a repeat checked on another device steps back one occurrence on its day")
    @MainActor
    func uncheckWithoutSavedDateStepsBackOnTheRepeatsDay() throws {
        let formatter = ISO8601DateFormatter()
        let todo = TodoItem(title: "Pay rent")
        todo.recurrence = Recurrence(frequency: .monthly, day: 31)
        todo.dueDate = try #require(formatter.date(from: "2027-02-28T00:00:00Z"))
        todo.completedAt = Date()

        TodoCompletionService.toggle(todo, allTodos: [todo])

        #expect(todo.dueDate == formatter.date(from: "2027-01-31T00:00:00Z"))
        #expect(todo.completedAt == nil)
    }
}
