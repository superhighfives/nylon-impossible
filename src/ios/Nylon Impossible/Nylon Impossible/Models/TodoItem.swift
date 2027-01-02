//
//  TodoItem.swift
//  Nylon Impossible
//
//  Created by Charlie Gleason on 1/16/26.
//

import Foundation
import SwiftData

/// Recurrence frequency for a repeating todo. Anchored on the todo's `dueDate`.
enum RecurrenceFrequency: String, Codable, CaseIterable {
    case daily
    case weekly
    case monthly
    case yearly
}

/// Recurrence rule attached to a todo. Wire format matches the server's JSON
/// shape so it can be sent/received without translation.
struct Recurrence: Codable, Sendable, Equatable {
    var frequency: RecurrenceFrequency
    /// The day of the month a monthly or yearly repeat falls on (1–31), so a
    /// repeat on the 31st comes back to the 31st after a short month. Nil for
    /// daily and weekly repeats, and for repeats stored before it existed.
    var day: Int? = nil
}

@Model
final class TodoItem {
    var id: UUID
    var userId: String?           // Clerk user ID (nil for local-only todos)
    // Parent todo id for subtasks; nil for top-level todos. One level only (a
    // subtask can't have subtasks) and immutable after creation. Stored as a
    // plain id rather than a SwiftData relationship — grouping and cascade are
    // handled explicitly, which avoids self-referential relationship pitfalls
    // and keeps the wire mapping trivial.
    var parentId: UUID?
    // Which list (Today/This week/Someday, or a custom list) this todo
    // belongs to. Stored as a plain id (not a SwiftData relationship) for the
    // same reasons as `parentId` — explicit grouping, trivial wire mapping.
    // Optional only for migration safety on existing local stores predating
    // this field; every todo the server returns carries one.
    //
    // An opaque server id String, not a UUID: the server's migrated system-list
    // ids are dashless 32-hex (`fb56f07a...`, see API migration 0024) which
    // `UUID(uuidString:)` rejects — a UUID type silently dropped them to nil and
    // left every list empty. A String holds any id shape the server sends.
    //
    // Deliberately NOT called `listId` — don't "tidy" it back. Two incompatible
    // `listId` columns exist in stores out in the wild: UUID (pre-#307) and
    // String (build 155, from #307's rename-and-re-add). A model attribute named
    // `listId` has to pick one type, and lightweight migration can't infer the
    // same-name type change for whichever store disagrees — that's the
    // `SwiftDataError.loadIssueModelContainer` in NYLON-IMPOSSIBLE-IOS-8. Under a
    // fresh name, both stores migrate by the two operations SwiftData always
    // infers: drop the old columns, add an optional new one.
    var listKey: String?
    // When `listKey` last changed (creation, manual move, or the server's
    // aging sweep) — mirrors the server's `listEnteredAt` column.
    var listEnteredAt: Date?
    var title: String
    // The server's `titleFromLink`: link processing wrote the title, and
    // nobody has renamed it since. Only such a title is the device's to
    // shorten (`LinkTitleService`). Any rename here clears it (`rename(to:)`).
    var titleFromLink: Bool = false
    // Local only, never synced: this device has had its one go at the title
    // (`LinkTitleService`), whether or not it found a better one, so it
    // doesn't load the page again on every sync.
    var linkTitleTried: Bool = false
    var itemNotes: String?  // Optional notes
    var isCompleted: Bool
    // When a repeating todo is "completed" its dueDate rolls forward instead of
    // persisting as done; this stamps when it was checked so it counts as done
    // (and stays off its list) until local midnight, then derives back to active. Nil
    // for todos never completed as a repeat.
    var completedAt: Date?
    var createdAt: Date
    var updatedAt: Date           // For sync conflict resolution
    var isSynced: Bool            // Whether this item has been synced to server
    // Soft delete for sync: hidden locally, sent as `deleted: true`, removed
    // once the server has it.
    //
    // Was `isDeleted`, which collides with SwiftData's own
    // `PersistentModel.isDeleted` (deleted from its context): once a model was
    // saved, reads returned that instead, so a todo deleted after it was
    // first saved synced as an ordinary update and never left the server.
    // `originalName` keeps the existing column, so stores migrate in place.
    @Attribute(originalName: "isDeleted") var isSoftDeleted: Bool
    var position: String = "a0"   // Fractional index for ordering
    var dueDate: Date?            // Optional due date
    var recurrenceFrequency: String?  // RecurrenceFrequency raw value; nil = non-repeating
    var recurrenceDay: Int?           // Recurrence.day: a monthly or yearly repeat's day of the month
    // Local only, never synced: the due date a repeat had when it was checked
    // here, so unchecking it puts that date back (as the web's undo does)
    // rather than stepping back one occurrence from the advanced date.
    var dueDateBeforeCompletion: Date?
    // Pinned todos render above unpinned ones and are reordered within their
    // own tier only. Clears to false when the todo is completed. Subtasks
    // never get this — no row toggle, no edit-sheet option.
    //
    // Was `sticky` before the Sticky → Pin rename. `originalName` lets
    // SwiftData's lightweight migration carry existing local values across
    // instead of dropping the column and defaulting every row to false.
    @Attribute(originalName: "sticky") var pinned: Bool = false
    var pendingUrls: [String] = [] // URLs waiting to be synced to server
    @Relationship(deleteRule: .cascade) var urls: [TodoUrl] = []

    init(title: String, userId: String? = nil, position: String = "a0") {
        self.id = UUID()
        self.userId = userId
        self.parentId = nil
        self.listKey = nil
        self.listEnteredAt = nil
        self.title = title
        self.itemNotes = nil
        self.isCompleted = false
        self.completedAt = nil
        self.position = position
        self.createdAt = Date()
        self.updatedAt = Date()
        self.isSynced = false
        self.isSoftDeleted = false
        self.dueDate = nil
        self.recurrenceFrequency = nil
        self.recurrenceDay = nil
        self.dueDateBeforeCompletion = nil
        self.pinned = false
        self.pendingUrls = []
    }
    
    /// Give the todo a new title and queue it for sync. A title chosen here
    /// isn't the link's any more, so nothing rewrites it.
    func rename(to newTitle: String) {
        title = newTitle
        titleFromLink = false
        markModified()
    }

    /// Mark as modified (for sync tracking)
    func markModified() {
        updatedAt = Date()
        isSynced = false
    }

    /// Mark as synced after a sync sent the change built when `updatedAt`
    /// was `sentUpdatedAt`. An edit or delete made while that request was in
    /// flight moved `updatedAt` on, so the server doesn't have it yet: the row
    /// stays unsynced, with its pending links, and the next sync sends it.
    func markSynced(sentUpdatedAt: Date) {
        guard updatedAt == sentUpdatedAt else { return }
        isSynced = true
        pendingUrls = []
    }

    /// Recurrence rule as a typed value. Mirrors the server's JSON shape.
    var recurrence: Recurrence? {
        get {
            guard let raw = recurrenceFrequency,
                  let freq = RecurrenceFrequency(rawValue: raw) else { return nil }
            return Recurrence(frequency: freq, day: recurrenceDay)
        }
        set {
            recurrenceFrequency = newValue?.frequency.rawValue
            // A repeat set without a day keeps the one it had while it's still
            // monthly or yearly; the server records the day by the same rule.
            switch newValue?.frequency {
            case .monthly?, .yearly?: recurrenceDay = newValue?.day ?? recurrenceDay
            default: recurrenceDay = nil
            }
        }
    }
    
    /// A repeat completed today reads as done until the user's local midnight,
    /// even though `isCompleted` stays false (its dueDate rolled forward). Uses
    /// the device's local calendar so it flips at the user's midnight.
    var isEffectivelyCompleted: Bool {
        if isCompleted { return true }
        guard let completedAt else { return false }
        return Calendar.current.isDateInToday(completedAt)
    }

    /// Check if todo is overdue
    var isOverdue: Bool {
        guard let dueDate = dueDate, !isEffectivelyCompleted else { return false }
        return DueDay.isOverdue(dueDate)
    }

    /// Deleted from the store: by a sync, or by another window. On the Mac
    /// each board column is its own view graph, so a row can redraw with a
    /// deleted todo before the query drops it, and reading an attribute it
    /// hadn't loaded yet traps (NYLON-IMPOSSIBLE-APPLE-Y). Check this first.
    /// A todo that was never inserted has no context either, but its id has no
    /// store identifier yet, so it isn't gone.
    var isGone: Bool {
        isDeleted || (modelContext == nil && persistentModelID.storeIdentifier != nil)
    }

    /// The app's order within one list: pinned first, then `position`. The
    /// iPhone's list pages (`TodoViewModel.pageTodos`) and the menu bar's
    /// Today rows (`TodayDigest.appOrdered`) both sort with this, so the two
    /// can't drift apart. `position` only means something among todos of the
    /// same list.
    static func listOrder(_ a: TodoItem, _ b: TodoItem) -> Bool {
        if a.pinned != b.pinned { return a.pinned }
        return a.position < b.position
    }
}
