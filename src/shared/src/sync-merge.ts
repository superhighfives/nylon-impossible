/**
 * Which copy of a todo a device keeps when a sync brings the server's. The
 * iPhone's mirror is `SyncMerge.takesServerCopy` in
 * src/ios/Nylon Impossible/Nylon Impossible/Utils/SyncMerge.swift; both are
 * tested against src/shared/src/sync-merge-fixtures.json, so change them
 * together. (The web has no copy of its own: it always shows the server's.)
 */

/** A device's copy of a todo, as far as this choice goes. */
export interface DeviceCopy {
  /** When it was last edited (on this device), or the server copy's time. */
  updatedAt: Date;
  /** False while an edit made on this device hasn't reached the server. */
  synced: boolean;
}

/**
 * Whether the device replaces its copy with the server's. The server keeps
 * whole seconds, and of two edits in one second it keeps the one it got last,
 * so times are compared in seconds: a copy from a later second wins, and one
 * from the same second wins unless the device's own copy has an edit still to
 * send (which the server will take, being from that second too).
 */
export function takesServerCopy(
  local: DeviceCopy,
  remote: { updatedAt: Date },
): boolean {
  const mine = Math.floor(local.updatedAt.getTime() / 1000);
  const theirs = Math.floor(remote.updatedAt.getTime() / 1000);
  return theirs > mine || (theirs === mine && local.synced);
}
