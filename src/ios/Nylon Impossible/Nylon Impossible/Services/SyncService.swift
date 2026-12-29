//
//  SyncService.swift
//  Nylon Impossible
//
//  Created by Charlie Gleason on 2/20/26.
//

import Foundation
import Sentry
import SwiftData

@Observable
@MainActor
final class SyncService {
    private let authService: any AuthProviding
    private var _apiService: (any APIProviding)?
    // Not `private` — the SyncService+Lists.swift extension (split out to
    // keep this type's body under SwiftLint's length limit) needs to read it.
    var modelContext: ModelContext?
    
    /// Expose API service for direct API calls (e.g. fetching URLs)
    var apiService: APIService? {
        _apiService as? APIService
    }

    private(set) var state: SyncState = .idle
    private(set) var lastSyncedAt: Date?

    let webSocketService: WebSocketService?

    /// Shortens long link titles and reads pages the API couldn't, on the
    /// device, after each sync (#1065). Set by the app; nil in tests and the
    /// screenshot routes.
    var linkTitles: LinkTitleService? {
        didSet {
            linkTitles?.onRenamed = { [weak self] in self?.syncAfterAction() }
        }
    }

    // UserDefaults key for persisting last sync time
    private let lastSyncedAtKey = "com.nylonimpossible.lastSyncedAt"

    init(authService: AuthService) {
        self.authService = authService
        let apiService = APIService(authService: authService)
        self._apiService = apiService
        self.webSocketService = WebSocketService(apiService: apiService)

        // Load last synced time from UserDefaults
        if let timestamp = UserDefaults.standard.object(forKey: lastSyncedAtKey) as? Date {
            lastSyncedAt = timestamp
        }

        // Wire up WebSocket sync callback
        webSocketService?.onSyncNeeded = { [weak self] in
            guard let self else { return }
            Task { @MainActor in
                await self.sync()
            }
        }
    }

    /// Test-friendly initializer that accepts protocol types
    init(authService: any AuthProviding, apiService: any APIProviding) {
        self.authService = authService
        self._apiService = apiService
        self.webSocketService = nil
    }

    func setModelContext(_ context: ModelContext) {
        self.modelContext = context
    }

    /// Trigger a sync after a user action, then notify other clients via WebSocket.
    func syncAfterAction() {
        Task { @MainActor in
            await sync()
            webSocketService?.notifyChanged()
        }
    }

    /// Connect WebSocket. Call when app enters foreground or after sign-in.
    func connectWebSocket() {
        webSocketService?.connect()
    }

    /// Disconnect WebSocket. Call when app enters background or on sign-out.
    func disconnectWebSocket() {
        webSocketService?.disconnect()
    }

    /// Perform a full sync with the server
    func sync() async {
        guard state != .syncing else { return }
        guard authService.isSignedIn, let userId = authService.userId else { return }
        guard modelContext != nil, let apiService = _apiService else { return }

        state = .syncing

        do {
            // 1. Gather local changes (unsynced items for this user), in
            // batches the server accepts, parents before subtasks
            var response: SyncResponse?
            for batch in try gatherLocalChanges(userId: userId).syncBatches() {
                // 2. Send to server, get remote changes
                // Always request all items (nil lastSyncedAt) so we can detect server-side deletions
                let batchResponse = try await apiService.sync(
                    lastSyncedAt: nil,
                    changes: batch
                )

                // 3. Apply all changes in a single atomic operation. Only this
                // batch is marked synced; a failure in a later one leaves the
                // rest queued for the next sync.
                try applySync(
                    remoteTodos: batchResponse.todos,
                    sentUpdatedAt: Dictionary(
                        batch.map { ($0.id, $0.updatedAt) },
                        uniquingKeysWith: { first, _ in first }
                    ),
                    userId: userId
                )
                response = batchResponse
            }
            guard let response else {
                state = lastSyncedAt.map { .success($0) } ?? .idle
                return
            }

            // Lists (Today/This week/Someday + custom) are server-authoritative
            // and rarely change — a lightweight fetch-and-upsert alongside the
            // main todo sync, not folded into the sync request/response body.
            await syncLists(apiService: apiService, userId: userId)

            // Recompute app icon badge after every sync (due-today / overdue).
            if let modelContext {
                BadgeService.refresh(modelContext: modelContext)
            }

            // 4. Update sync timestamp
            if let syncedAt = ISO8601DateFormatter().date(from: response.syncedAt) {
                lastSyncedAt = syncedAt
                UserDefaults.standard.set(syncedAt, forKey: lastSyncedAtKey)
            }

            // Log conflicts if any
            if !response.conflicts.isEmpty {
                print("[Sync] Conflicts: \(response.conflicts.count)")
                for conflict in response.conflicts {
                    print("[Sync]   - \(conflict.id): \(conflict.resolution)")
                }
            }

            state = .success(Date())

            // After the todo lands, in the background: nothing waits on it.
            if let linkTitles, let modelContext {
                Task { await linkTitles.run(in: modelContext) }
            }

        } catch {
            // Network failures are already reported (or dropped when transient) by
            // APIService; skip them here to avoid a duplicate Sentry issue.
            if !APIError.isNetworkFailure(error), !APIError.isTransientNetworkError(error) {
                SentrySDK.capture(error: error) { scope in
                    scope.setTag(value: "sync", key: "area")
                }
            }
            print("[Sync] Error: \(error)")
            // Transient connectivity blips (request cancelled by backgrounding,
            // offline, timed out) are expected on mobile and retried on the next
            // sync trigger, so they don't earn the error banner — fall back to
            // the last known-good state instead of alarming the user.
            if APIError.isTransientNetworkError(error) {
                state = lastSyncedAt.map { .success($0) } ?? .idle
            } else {
                state = .error(SyncErrorMessage.text(for: error))
            }
        }
    }

    /// Put the error line away. Unsynced changes stay queued; the next sync
    /// (any edit, a pull to refresh, coming back to the app) sends them, and
    /// a new failure shows the line again.
    func dismissError() {
        guard case .error = state else { return }
        state = lastSyncedAt.map { .success($0) } ?? .idle
    }

    #if DEBUG
    /// The DEBUG screen routes' sync failure, without a network.
    func showErrorForScreenshot(_ message: String) {
        state = .error(message)
    }
    #endif

    /// Before sign-out: send what's waiting, then say whether it all went.
    /// False means changes are still on this device only, and the next
    /// account to sign in here would remove them (`removeOtherAccountsData`).
    func sendPendingChanges() async -> Bool {
        // `sync()` returns straight away while another sync runs, so let that
        // one finish first. Five seconds at most: then ask the user.
        var waits = 0
        while state == .syncing && waits < 50 {
            try? await Task.sleep(for: .milliseconds(100))
            waits += 1
        }
        await sync()
        guard let userId = authService.userId else { return true }
        return (try? gatherLocalChanges(userId: userId).isEmpty) ?? false
    }

    /// Remove the todos and lists of any account other than the one signed
    /// in. Sign-out leaves the local store as it is (a session can also end by
    /// expiring, with no sign-out step), and the board shows every row in it,
    /// so without this the next account on the device sees the last one's.
    /// Local-only todos (no `userId`) stay for `migrateLocalTodos`.
    func removeOtherAccountsData() {
        guard let userId = authService.userId, let modelContext else { return }

        do {
            let todos = try modelContext.fetch(FetchDescriptor<TodoItem>(
                predicate: #Predicate { $0.userId != nil && $0.userId != userId }
            ))
            let lists = try modelContext.fetch(FetchDescriptor<TodoListModel>(
                predicate: #Predicate { $0.userId != userId }
            ))
            if todos.isEmpty && lists.isEmpty { return }

            // One at a time, so each todo's links go with it (cascade).
            for todo in todos { modelContext.delete(todo) }
            for list in lists { modelContext.delete(list) }
            try modelContext.save()
        } catch {
            SentrySDK.capture(error: error) { scope in
                scope.setTag(value: "account-switch", key: "area")
            }
        }
    }

    /// Migrate existing local todos to the user's account on first sign-in
    func migrateLocalTodos() async {
        guard authService.isSignedIn, let userId = authService.userId else { return }
        guard let modelContext else { return }

        do {
            // Find all local-only todos (no userId)
            let descriptor = FetchDescriptor<TodoItem>(
                predicate: #Predicate { $0.userId == nil && !$0.isSoftDeleted }
            )
            let localTodos = try modelContext.fetch(descriptor)

            if localTodos.isEmpty { return }

            print("Migrating \(localTodos.count) local todos to user account")

            // Assign userId to all local todos
            for todo in localTodos {
                todo.userId = userId
                todo.isSynced = false
                todo.markModified()
            }

            try modelContext.save()

            // Trigger a sync to upload them
            await sync()

        } catch {
            // Network failures are already reported (or dropped when transient) by
            // APIService; skip them here to avoid a duplicate Sentry issue.
            if !APIError.isNetworkFailure(error), !APIError.isTransientNetworkError(error) {
                SentrySDK.capture(error: error) { scope in
                    scope.setTag(value: "migration", key: "area")
                }
            }
            print("Migration error: \(error)")
        }
    }

    /// Reset sync state (used on sign out)
    func reset() {
        webSocketService?.disconnect()
        lastSyncedAt = nil
        state = .idle
        UserDefaults.standard.removeObject(forKey: lastSyncedAtKey)
    }
}
