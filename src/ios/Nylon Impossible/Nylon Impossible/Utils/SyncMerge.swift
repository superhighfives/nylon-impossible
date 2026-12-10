//
//  SyncMerge.swift
//  Nylon Impossible
//
//  Swift mirror of `takesServerCopy` in src/shared/src/sync-merge.ts. Both
//  are tested against src/shared/src/sync-merge-fixtures.json, so change them
//  together: same rule, same answers.
//

import Foundation

/// Which copy of a todo the iPhone keeps when a sync brings the server's.
enum SyncMerge {
    /// Whether the device replaces its copy with the server's. The server
    /// keeps whole seconds, and of two edits in one second it keeps the one it
    /// got last, so times are compared in seconds: a copy from a later second
    /// wins, and one from the same second wins unless the device's own copy
    /// has an edit still to send (which the server will take, being from that
    /// second too).
    static func takesServerCopy(localUpdatedAt: Date, synced: Bool, remoteUpdatedAt: Date) -> Bool {
        let mine = (localUpdatedAt.timeIntervalSince1970).rounded(.down)
        let theirs = (remoteUpdatedAt.timeIntervalSince1970).rounded(.down)
        return theirs > mine || (theirs == mine && synced)
    }
}
