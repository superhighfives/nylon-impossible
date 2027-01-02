//
//  TodoItem+Remote.swift
//  Nylon Impossible
//
//  How a server row lands in the local store. Shared by `SyncService` (the
//  app's full sync) and `WidgetServerRefresh` (the iOS widget's own pull), so
//  the two can't disagree about which fields a newer server row overwrites.
//

import Foundation

extension TodoItem {
    /// A local copy of a todo that only exists on the server so far.
    convenience init(remote: APITodo, id: UUID, userId: String) {
        self.init(title: remote.title, userId: userId, position: remote.position ?? "a0")
        self.id = id
        parentId = remote.parentId.flatMap { UUID(uuidString: $0) }
        listKey = remote.listId?.lowercased()
        listEnteredAt = remote.listEnteredAt ?? Date()
        titleFromLink = remote.titleFromLink ?? false
        itemNotes = remote.notes
        isCompleted = remote.completed
        completedAt = remote.completedAt
        dueDate = remote.dueDate
        recurrence = remote.recurrence
        pinned = remote.isPinned
        createdAt = remote.createdAt
        updatedAt = remote.updatedAt
        isSynced = true
        isSoftDeleted = false
    }

    /// Whether every field `apply(remote:)` copies already holds the server's
    /// value. A sync brings back every todo, and most are unchanged: skipping
    /// those keeps the save from rewriting the whole list.
    func matches(remote: APITodo) -> Bool {
        title == remote.title
            && titleFromLink == (remote.titleFromLink ?? false)
            && parentId == remote.parentId.flatMap { UUID(uuidString: $0) }
            && (remote.listId == nil || remote.listId?.lowercased() == listKey?.lowercased())
            && (remote.listEnteredAt == nil || remote.listEnteredAt == listEnteredAt)
            && itemNotes == remote.notes
            && isCompleted == remote.completed
            && completedAt == remote.completedAt
            && position == (remote.position ?? position)
            && dueDate == remote.dueDate
            && recurrence == remote.recurrence
            && pinned == remote.isPinned
    }

    /// Take the server's copy of every user-editable field. Callers decide
    /// whether it should win (`SyncMerge.takesServerCopy`); this only does
    /// the copying.
    func apply(remote: APITodo) {
        title = remote.title
        titleFromLink = remote.titleFromLink ?? false
        parentId = remote.parentId.flatMap { UUID(uuidString: $0) }
        if let remoteListId = remote.listId, remoteListId.lowercased() != listKey?.lowercased() {
            listKey = remoteListId.lowercased()
            listEnteredAt = Date()
        }
        // The server's time wins, so This week fades by when the sweep will
        // move it, not by when this device first saw the move.
        if let remoteEntered = remote.listEnteredAt {
            listEnteredAt = remoteEntered
        }
        itemNotes = remote.notes
        isCompleted = remote.completed
        completedAt = remote.completedAt
        position = remote.position ?? position
        dueDate = remote.dueDate
        recurrence = remote.recurrence
        // pinned is user-toggled, so it follows the same last-write-wins
        // resolution as the other user-editable fields here.
        pinned = remote.isPinned
        updatedAt = remote.updatedAt
        isSynced = true
    }
}
