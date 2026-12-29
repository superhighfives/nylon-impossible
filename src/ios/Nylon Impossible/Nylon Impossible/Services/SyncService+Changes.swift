//
//  SyncService+Changes.swift
//  Nylon Impossible
//
//  Gathering local changes for the sync request. Split from SyncService.swift
//  to keep its type body under SwiftLint's length limit; like
//  SyncService+Lists.swift it has no state of its own.
//

import Foundation
import SwiftData

extension SyncService {
    /// Every unsynced change for this user, as the sync request sends it.
    func gatherLocalChanges(userId: String) throws -> [TodoChange] {
        guard let modelContext else { return [] }

        // Fetch unsynced items for this user
        let descriptor = FetchDescriptor<TodoItem>(
            predicate: #Predicate { $0.userId == userId && !$0.isSynced }
        )
        let unsyncedItems = try modelContext.fetch(descriptor)

        return unsyncedItems.map(TodoChange.init).orderedForSync()
    }
}
