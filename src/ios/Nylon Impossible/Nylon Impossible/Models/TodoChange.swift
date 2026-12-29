//
//  TodoChange.swift
//  Nylon Impossible
//
//  The `POST /todos/sync` request shape. Split out of APIService.swift so
//  BackgroundSyncService — which the Siri intent and the widget extension both
//  use to upload without the full API client — can build a payload without
//  dragging the client (and Sentry) in with it.
//

import Foundation

struct SyncRequest: Codable, Sendable {
    let lastSyncedAt: Date?
    let changes: [TodoChange]
}

struct TodoUrlChange: Codable, Sendable, Equatable {
    let url: String
}

struct TodoChange: Codable, Sendable {
    let id: String
    let parentId: String?  // Set on create for subtasks; server ignores on update
    let listId: String?    // Set on create (defaults to Today server-side) or a manual list move
    let title: String?
    let notes: String?
    let completed: Bool?
    let position: String?
    let dueDate: Date?
    let recurrence: Recurrence?
    let completedAt: Date?
    let updatedAt: Date
    let deleted: Bool?
    let pinned: Bool?
    let urls: [TodoUrlChange]?

    enum CodingKeys: String, CodingKey {
        case id, parentId, listId, title, notes, completed, position, dueDate,
             recurrence, completedAt, updatedAt, deleted, pinned, urls
    }

    // Custom encode so `completedAt` is sent explicitly — as JSON null when nil —
    // rather than omitted like the other optionals. The server distinguishes
    // "clear it" (null) from "leave alone" (absent), so undoing a completed
    // repeat (which nils completedAt locally) must reach the server as null.
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encodeIfPresent(parentId, forKey: .parentId)
        try c.encodeIfPresent(listId, forKey: .listId)
        try c.encodeIfPresent(title, forKey: .title)
        try c.encodeIfPresent(notes, forKey: .notes)
        try c.encodeIfPresent(completed, forKey: .completed)
        try c.encodeIfPresent(position, forKey: .position)
        try c.encodeIfPresent(dueDate, forKey: .dueDate)
        try c.encodeIfPresent(recurrence, forKey: .recurrence)
        // A delete carries no field updates, so only send completedAt for live
        // todos — otherwise a delete would spuriously null it.
        if deleted != true {
            try c.encode(completedAt, forKey: .completedAt)
        }
        try c.encode(updatedAt, forKey: .updatedAt)
        try c.encodeIfPresent(deleted, forKey: .deleted)
        try c.encodeIfPresent(pinned, forKey: .pinned)
        try c.encodeIfPresent(urls, forKey: .urls)
    }
}

extension TodoChange {
    /// The change `todo` sends: every field for a live todo, and only its id,
    /// `updatedAt` and `deleted` for a deleted one. The app's sync and
    /// BackgroundSyncService (the background task, the widget and Siri) both
    /// build their payload with this, so the two can't drift.
    init(_ todo: TodoItem) {
        // A delete carries no field updates.
        let live = !todo.isSoftDeleted
        self.init(
            // Lowercased to match web-generated IDs in D1.
            id: todo.id.uuidString.lowercased(),
            // Immutable; honoured only on create, but harmless to resend.
            parentId: live ? todo.parentId?.uuidString.lowercased() : nil,
            listId: live ? todo.listKey?.lowercased() : nil,
            title: live ? todo.title : nil,
            // The editor stops at the limit, but notes saved before it did
            // could be longer, and /sync rejects the whole push for one.
            // Cut, so the rest of this device's changes still sync.
            notes: live ? todo.itemNotes.map { TodoText.capNotes($0) } : nil,
            completed: live ? todo.isCompleted : nil,
            position: live ? todo.position : nil,
            dueDate: live ? todo.dueDate : nil,
            recurrence: live ? todo.recurrence : nil,
            completedAt: live ? todo.completedAt : nil,
            updatedAt: todo.updatedAt,
            deleted: live ? nil : true,
            pinned: live ? todo.pinned : nil,
            urls: live && !todo.pendingUrls.isEmpty
                ? todo.pendingUrls.map { TodoUrlChange(url: $0) }
                : nil
        )
    }

    /// Most changes one `/todos/sync` accepts (`SYNC_CHANGES_MAX` in
    /// @nylon-impossible/shared). A longer queue goes in batches of this many.
    static let syncBatchMax = 500
}

extension Array where Element == TodoChange {
    /// The changes in requests of at most `size`, parents before subtasks
    /// across all of them: the server sorts parents first only within one
    /// request, and rejects a subtask whose parent it hasn't seen. Always at
    /// least one batch, so an empty queue still pulls the server's todos.
    func syncBatches(of size: Int = TodoChange.syncBatchMax) -> [[TodoChange]] {
        let ordered = orderedForSync()
        guard !ordered.isEmpty else { return [[]] }
        return stride(from: 0, to: ordered.count, by: size).map {
            Array(ordered[$0..<Swift.min($0 + size, ordered.count)])
        }
    }

    /// Create parent todos before subtasks so self-referential parentId inserts
    /// succeed when both were created offline before the next sync.
    func orderedForSync() -> [TodoChange] {
        let parentRank: (TodoChange) -> Int = { $0.parentId == nil ? 0 : 1 }
        return enumerated()
            .sorted { lhs, rhs in
                let lhsRank = parentRank(lhs.element)
                let rhsRank = parentRank(rhs.element)
                return lhsRank == rhsRank ? lhs.offset < rhs.offset : lhsRank < rhsRank
            }
            .map(\.element)
    }
}
