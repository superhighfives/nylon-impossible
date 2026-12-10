//
//  SyncService+Apply.swift
//  Nylon Impossible
//
//  Applying a sync response to the local store. Split from SyncService.swift
//  to keep its type body under SwiftLint's length limit; like
//  SyncService+Changes.swift it has no state of its own.
//

import Foundation
import SwiftData

extension SyncService {
    /// Apply all sync changes in a single atomic operation. `sentUpdatedAt`
    /// is each sent change's `updatedAt`, by todo id.
    func applySync(
        remoteTodos: [APITodo],
        sentUpdatedAt: [String: Date],
        userId: String
    ) throws {
        guard let modelContext else { return }

        let remoteIds = Set(remoteTodos.compactMap { UUID(uuidString: $0.id) })

        // One fetch up front, then lookups by id. Querying per todo (three
        // times over) hung the main thread for seconds on a full list, on
        // every client at once, since each edit makes them all sync.
        var allTodos = FetchDescriptor<TodoItem>()
        allTodos.relationshipKeyPathsForPrefetching = [\.urls]
        var todosById = try modelContext.fetch(allTodos)
            .reduce(into: [UUID: TodoItem]()) { dict, todo in
                if dict[todo.id] == nil { dict[todo.id] = todo }
            }

        // Rows step 1 replaced with the server's copy: they match it now.
        var takenFromServer = Set<UUID>()

        // Step 1: Apply remote changes
        for remote in remoteTodos {
            guard let remoteId = UUID(uuidString: remote.id) else { continue }

            if let local = todosById[remoteId] {
                // Skip items that are locally soft-deleted and pending sync.
                // The local delete intent should be preserved until the server
                // processes it (which it already has in this sync cycle).
                if local.isSoftDeleted && !local.isSynced {
                    continue
                }

                // Which copy wins: SyncMerge (last write wins, in the
                // server's whole seconds). A copy that already matches needs
                // no write. A local edit still to send stays, and the next
                // sync sends it.
                if SyncMerge.takesServerCopy(
                    localUpdatedAt: local.updatedAt,
                    synced: local.isSynced,
                    remoteUpdatedAt: remote.updatedAt
                ), !local.matches(remote: remote) {
                    local.apply(remote: remote)
                    takenFromServer.insert(remoteId)
                }
            } else {
                // New remote item - create locally
                let todo = TodoItem(remote: remote, id: remoteId, userId: userId)
                modelContext.insert(todo)
                todosById[remoteId] = todo
                takenFromServer.insert(remoteId)
            }
        }

        // Step 2: Mark the sent changes synced and clear their pending URLs,
        // but only where the row is still what was sent. One edited or
        // deleted during the request stays unsynced, so steps 3 and 4 leave
        // it alone and the next sync sends it.
        for (changeId, sentAt) in sentUpdatedAt {
            guard let uuid = UUID(uuidString: changeId),
                  let todo = todosById[uuid] else { continue }
            if takenFromServer.contains(uuid) {
                todo.isSynced = true
                todo.pendingUrls = []
            } else {
                todo.markSynced(sentUpdatedAt: sentAt)
            }
        }

        // Step 3: Remove local synced items that no longer exist on the server
        // (deleted via web or another client)
        let localDescriptor = FetchDescriptor<TodoItem>(
            predicate: #Predicate { $0.userId == userId && $0.isSynced && !$0.isSoftDeleted }
        )
        let localSyncedTodos = try modelContext.fetch(localDescriptor)

        for local in localSyncedTodos {
            if !remoteIds.contains(local.id) {
                modelContext.delete(local)
                todosById[local.id] = nil
            }
        }

        // Step 4: Clean up soft-deleted items that have been synced
        let deleteDescriptor = FetchDescriptor<TodoItem>(
            predicate: #Predicate { $0.userId == userId && $0.isSoftDeleted && $0.isSynced }
        )
        let toDelete = try modelContext.fetch(deleteDescriptor)

        for todo in toDelete {
            modelContext.delete(todo)
            todosById[todo.id] = nil
        }

        // Step 5: Sync URLs (server is authoritative — upsert to avoid momentary disappearance)
        for remote in remoteTodos {
            guard let remoteId = UUID(uuidString: remote.id),
                  let todo = todosById[remoteId] else { continue }

            let remoteUrls = remote.urls ?? []
            let remoteUrlIds = Set(remoteUrls.map { $0.id })
            let existingById = todo.urls.reduce(into: [:]) { dict, url in dict[url.id] = url }

            // Most syncs change no links at all. Writing them anyway marks
            // every todo dirty, so the save rewrites the whole list.
            if remoteUrlIds == Set(existingById.keys),
               remoteUrls.allSatisfy({ existingById[$0.id]?.updatedAt == $0.updatedAt }) {
                continue
            }

            // Delete URLs no longer present on the server
            for url in todo.urls where !remoteUrlIds.contains(url.id) {
                modelContext.delete(url)
            }

            // Update existing URLs in place, insert new ones
            var updatedUrls: [TodoUrl] = []
            for remoteUrl in remoteUrls {
                if let existing = existingById[remoteUrl.id] {
                    existing.apply(remoteUrl)
                    updatedUrls.append(existing)
                } else {
                    let newUrl = TodoUrl(from: remoteUrl)
                    modelContext.insert(newUrl)
                    updatedUrls.append(newUrl)
                }
            }
            todo.urls = updatedUrls
        }

        // Single save for the entire operation
        try modelContext.save()
    }
}
