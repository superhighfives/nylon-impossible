import Foundation
import SwiftData
import Testing
@testable import Nylon_Impossible

/// Deleting your account on iPhone goes back to sign-in in one movement: the
/// Settings sheet closes, then the session ends. It used to pop Settings
/// after signing out, which slid back to the account page and dropped the
/// sheet to half height on the way (#884). The Mac goes through the same
/// steps, with nothing to close (#1073).
@Suite("Account deletion")
@MainActor
struct AccountDeletionTests {
    struct Failure: Error {}

    final class Steps {
        var log: [String] = []
    }

    private func run(_ steps: Steps, failing: Bool = false) async throws {
        try await AccountDeletion.run(
            deleteAccount: {
                steps.log.append("delete")
                if failing { throw Failure() }
            },
            clearLocalData: { steps.log.append("clear") },
            closeSheet: { steps.log.append("close") },
            signOut: { steps.log.append("signOut") }
        )
    }

    @Test("Closes the whole sheet before signing out")
    func closesTheSheetBeforeSigningOut() async throws {
        let steps = Steps()
        try await run(steps)
        #expect(steps.log == ["delete", "clear", "close", "signOut"])
    }

    @Test("A failed delete keeps the sheet open, the local data and the session")
    func failedDeleteChangesNothing() async {
        let steps = Steps()
        await #expect(throws: Failure.self) { try await run(steps, failing: true) }
        #expect(steps.log == ["delete"])
    }

    @Test("The local wipe empties todos, links and lists")
    func clearLocalDataEmptiesTheStore() throws {
        let container = try ModelContainer(
            for: TodoItem.self, TodoUrl.self, TodoListModel.self,
            configurations: ModelConfiguration(isStoredInMemoryOnly: true)
        )
        let context = container.mainContext
        let todo = TodoItem(title: "Buy milk")
        context.insert(todo)
        func link(_ url: String) -> TodoUrl {
            TodoUrl(
                id: UUID().uuidString, url: url, title: nil, itemDescription: nil,
                siteName: nil, favicon: nil, image: nil, position: "a0",
                fetchStatus: "pending", fetchedAt: nil, createdAt: Date(), updatedAt: Date()
            )
        }
        let attached = link("https://example.com")
        context.insert(attached)
        todo.urls.append(attached)
        // A link with no todo, so its delete can't ride on the cascade.
        context.insert(link("https://example.org"))
        context.insert(TodoListModel(id: UUID().uuidString, userId: "user", name: "Groceries"))
        try context.save()

        AccountDeletion.clearLocalData(in: context)

        #expect(try context.fetchCount(FetchDescriptor<TodoItem>()) == 0)
        #expect(try context.fetchCount(FetchDescriptor<TodoUrl>()) == 0)
        #expect(try context.fetchCount(FetchDescriptor<TodoListModel>()) == 0)
    }
}
