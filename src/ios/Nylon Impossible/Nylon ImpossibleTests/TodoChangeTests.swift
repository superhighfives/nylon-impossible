import Testing
import Foundation
@testable import Nylon_Impossible

/// `TodoChange.init(_:)` is the one place a sync payload is built, for the
/// app's sync and for BackgroundSyncService (the background task, the widget
/// and Siri) alike.
@Suite("TodoChange from a todo")
struct TodoChangeTests {
    @Test("A live todo sends every field")
    func liveTodo() {
        let parent = UUID()
        let due = Date(timeIntervalSince1970: 1_800_000_000)
        let done = Date(timeIntervalSince1970: 1_800_000_100)
        let updated = Date(timeIntervalSince1970: 1_800_000_200)

        let todo = TodoItem(title: "Water plants", userId: "user_1", position: "a3")
        todo.parentId = parent
        todo.listKey = "THIS-WEEK"
        todo.itemNotes = "The ferns too"
        todo.isCompleted = true
        todo.completedAt = done
        todo.dueDate = due
        todo.recurrence = Recurrence(frequency: .monthly, day: 14)
        todo.pinned = true
        todo.pendingUrls = ["https://example.com/a", "https://example.com/b"]
        todo.updatedAt = updated

        let change = TodoChange(todo)

        #expect(change.id == todo.id.uuidString.lowercased())
        #expect(change.parentId == parent.uuidString.lowercased())
        #expect(change.listId == "this-week")
        #expect(change.title == "Water plants")
        #expect(change.notes == "The ferns too")
        #expect(change.completed == true)
        #expect(change.position == "a3")
        #expect(change.dueDate == due)
        #expect(change.recurrence == Recurrence(frequency: .monthly, day: 14))
        #expect(change.completedAt == done)
        #expect(change.updatedAt == updated)
        #expect(change.deleted == nil)
        #expect(change.pinned == true)
        #expect(change.urls == [
            TodoUrlChange(url: "https://example.com/a"),
            TodoUrlChange(url: "https://example.com/b")
        ])
    }

    @Test("A live todo with no pending links sends no urls")
    func noPendingUrls() {
        let todo = TodoItem(title: "Plain", userId: "user_1")
        #expect(TodoChange(todo).urls == nil)
    }

    @Test("A deleted todo sends only its id, updatedAt and deleted")
    func deletedTodo() throws {
        let updated = Date(timeIntervalSince1970: 1_800_000_200)
        let todo = TodoItem(title: "Gone", userId: "user_1", position: "a3")
        todo.parentId = UUID()
        todo.listKey = "today"
        todo.itemNotes = "Notes"
        todo.isCompleted = true
        todo.completedAt = updated
        todo.dueDate = updated
        todo.recurrence = Recurrence(frequency: .daily, day: nil)
        todo.pinned = true
        todo.pendingUrls = ["https://example.com"]
        todo.isSoftDeleted = true
        todo.updatedAt = updated

        let change = TodoChange(todo)

        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        let json = try #require(
            JSONSerialization.jsonObject(with: encoder.encode(change)) as? [String: Any]
        )
        #expect(Set(json.keys) == ["id", "updatedAt", "deleted"])
        #expect(json["id"] as? String == todo.id.uuidString.lowercased())
        #expect(json["deleted"] as? Bool == true)
    }

    @Test("Notes over the limit are cut to it, at a character boundary")
    func capsOverlongNotes() {
        let ascii = TodoItem(title: "Pasted")
        ascii.itemNotes = String(repeating: "a", count: 120_000)
        let notes = TodoChange(ascii).notes
        #expect(notes?.utf16.count == TodoText.notesMax)

        // An emoji (2 UTF-16 units) straddling the limit is dropped whole.
        let emoji = TodoItem(title: "Emoji")
        emoji.itemNotes = String(repeating: "a", count: TodoText.notesMax - 1) + "😀😀"
        #expect(TodoChange(emoji).notes == String(repeating: "a", count: TodoText.notesMax - 1))
    }
}
