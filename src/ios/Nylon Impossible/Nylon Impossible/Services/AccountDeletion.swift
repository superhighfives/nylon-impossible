//
//  AccountDeletion.swift
//  Nylon Impossible
//
//  Deleting your account, on the iPhone and the Mac alike. Both Settings
//  screens call `run` with their own steps, so the order is the same and
//  `AccountDeletionTests` covers both (#1073).
//

import SwiftData

/// The steps after "Delete" is confirmed, in order. The server removes the
/// Clerk user too, so all that's left is local state and the session. The
/// local data goes while the full-height sheet still covers the board; then
/// the Settings sheet closes before signing out, as Sign out does. It never
/// goes back through the account page: that slid Settings away and dropped
/// the sheet to half height on the way to sign-in (#884). The Mac's Settings
/// window stays open and shows the signed-out state, so its `closeSheet`
/// does nothing.
@MainActor
enum AccountDeletion {
    static func run(
        deleteAccount: () async throws -> Void,
        clearLocalData: () -> Void,
        closeSheet: () -> Void,
        signOut: () async -> Void
    ) async throws {
        try await deleteAccount()
        clearLocalData()
        closeSheet()
        await signOut()
    }

    /// Wipes the local todos, links and lists once the account is gone. The
    /// server has already deleted it, so a failure here is logged rather
    /// than shown or retried: signing out still goes ahead.
    static func clearLocalData(in context: ModelContext) {
        do {
            try context.deleteAllTodoData()
        } catch {
            print("[AccountDeletion] Failed to clear local data: \(error)")
        }
    }
}

extension ModelContext {
    /// Deletes every todo, link and list in the store, and saves.
    func deleteAllTodoData() throws {
        try delete(model: TodoItem.self)
        try delete(model: TodoUrl.self)
        try delete(model: TodoListModel.self)
        try save()
    }
}
