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
}
