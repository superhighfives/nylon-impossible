import Foundation
@testable import Nylon_Impossible

@MainActor
final class MockAPIService: APIProviding {
    var syncResponse: SyncResponse = SyncResponse(
        todos: [],
        syncedAt: "2025-01-01T00:00:00.000Z",
        conflicts: []
    )
    var syncError: Error?
    var lastSyncRequest: (lastSyncedAt: Date?, changes: [TodoChange])?
    /// Every sync request's changes, in order.
    var syncRequests: [[TodoChange]] = []
    /// Answers a sync in place of `syncResponse`, e.g. as a server would.
    var syncHandler: (([TodoChange]) throws -> SyncResponse)?

    var getMeResponse: APIUser = APIUser(
        id: "mock-user-id",
        email: "test@example.com",
        theme: "system",
        createdAt: Date(timeIntervalSince1970: 1735689600),
        updatedAt: Date(timeIntervalSince1970: 1735689600)
    )
    var getMeError: Error?

    var updateMeResponse: APIUser?
    var updateMeError: Error?
    var lastUpdateMeRequest: UpdateUserRequest?

    func sync(lastSyncedAt: Date?, changes: [TodoChange]) async throws -> SyncResponse {
        lastSyncRequest = (lastSyncedAt, changes)
        syncRequests.append(changes)
        if let error = syncError {
            throw error
        }
        if let syncHandler {
            return try syncHandler(changes)
        }
        return syncResponse
    }

    func getMe() async throws -> APIUser {
        if let error = getMeError {
            throw error
        }
        return getMeResponse
    }

    func updateMe(_ request: UpdateUserRequest) async throws -> APIUser {
        lastUpdateMeRequest = request
        if let error = updateMeError {
            throw error
        }
        return updateMeResponse ?? APIUser(
            id: getMeResponse.id,
            email: getMeResponse.email,
            theme: request.theme ?? getMeResponse.theme,
            timezone: request.timezone ?? getMeResponse.timezone,
            timezoneAuto: request.timezoneAuto ?? getMeResponse.timezoneAuto,
            createdAt: getMeResponse.createdAt,
            updatedAt: Date()
        )
    }

    var deleteMeError: Error?
    var deleteMeCallCount = 0

    func deleteMe() async throws {
        deleteMeCallCount += 1
        if let error = deleteMeError {
            throw error
        }
    }

    var disconnectGmailError: Error?
    var disconnectGmailCallCount = 0

    func disconnectGmail() async throws {
        disconnectGmailCallCount += 1
        if let error = disconnectGmailError {
            throw error
        }
        getMeResponse = APIUser(
            id: getMeResponse.id,
            email: getMeResponse.email,
            theme: getMeResponse.theme,
            timezone: getMeResponse.timezone,
            timezoneAuto: getMeResponse.timezoneAuto,
            lastSweep: getMeResponse.lastSweep,
            isAdmin: getMeResponse.isAdmin,
            gmailAccounts: [],
            createdAt: getMeResponse.createdAt,
            updatedAt: getMeResponse.updatedAt
        )
    }

    var processTodoError: Error?
    var processTodoLinkCount: Int = 1
    var lastProcessTodoId: String?

    func processTodo(todoId: String) async throws -> Int {
        lastProcessTodoId = todoId
        if let error = processTodoError {
            throw error
        }
        return processTodoLinkCount
    }

    var createWsTicketResponse = "mock-ticket"
    var createWsTicketError: Error?
    var createWsTicketCallCount = 0
    /// While true, `createWsTicket()` waits, as a slow ticket request would.
    var createWsTicketHeld = false

    func createWsTicket() async throws -> String {
        createWsTicketCallCount += 1
        while createWsTicketHeld {
            await Task.yield()
        }
        if let error = createWsTicketError {
            throw error
        }
        return createWsTicketResponse
    }

    var submitFeedbackResult = FeedbackResult(
        issueNumber: 1,
        issueUrl: URL(string: "https://github.com/superhighfives/nylon-feedback/issues/1")!
    )
    var submitFeedbackError: Error?
    var lastFeedbackRequest: FeedbackRequest?

    func submitFeedback(_ request: FeedbackRequest) async throws -> FeedbackResult {
        lastFeedbackRequest = request
        if let error = submitFeedbackError {
            throw error
        }
        return submitFeedbackResult
    }

    var listsToReturn: [APIList] = []
    var listListsError: Error?

    func listLists() async throws -> [APIList] {
        if let error = listListsError { throw error }
        return listsToReturn
    }

    var createListError: Error?
    var lastCreateList: (name: String, position: String?)?

    func createList(name: String, position: String?) async throws -> APIList {
        lastCreateList = (name, position)
        if let error = createListError { throw error }
        let now = Date()
        return APIList(
            id: UUID().uuidString, userId: "test-user", name: name,
            kind: "custom", systemKind: nil, position: position ?? "a0",
            createdAt: now, updatedAt: now
        )
    }

    var updateListError: Error?
    var lastUpdateList: (id: String, name: String?, position: String?)?
    var updateListCalls: [(id: String, name: String?, position: String?)] = []

    func updateList(id: String, name: String?, position: String?) async throws -> APIList {
        lastUpdateList = (id, name, position)
        updateListCalls.append((id, name, position))
        if let error = updateListError { throw error }
        let now = Date()
        return APIList(
            id: id, userId: "test-user", name: name ?? "List",
            kind: "custom", systemKind: nil, position: position ?? "a0",
            createdAt: now, updatedAt: now
        )
    }

    var deleteListError: Error?
    var lastDeleteListId: String?
    var deleteListTodoCount: Int = 0

    func deleteList(id: String) async throws -> Int {
        lastDeleteListId = id
        if let error = deleteListError { throw error }
        return deleteListTodoCount
    }
}
