//
//  TodoCompletionService.swift
//  Nylon Impossible
//
//  Completing a todo is more than flipping a flag: a repeat rolls its dueDate
//  forward and re-places itself, a completed todo unpins, unchecking moves
//  the todo to the end of its list, and subtasks follow their parent. That
//  logic started in `TodoViewModel` and lives here so contexts without a view
//  model — the widget's toggle intent — get the same behaviour rather than a
//  second, subtly different implementation.
//

import Foundation
import SwiftData

enum TodoCompletionService {
    static func toggle(_ todo: TodoItem, allTodos: [TodoItem], lists: [TodoListModel] = []) {
        // Undo a repeat that's checked via completedAt (stamped, not persistently
        // done). Always clear the stamp so it can never stay stuck as completed —
        // even if the recurrence or dueDate was since removed. Put back the due
        // date it had when it was checked here, as the web's undo does
        // (useTodoActions); without one (checked on another device), step back
        // one occurrence. Must be checked before the completion branch below,
        // which an effectively-completed repeat also matches.
        if !todo.isCompleted, todo.isEffectivelyCompleted {
            if let saved = todo.dueDateBeforeCompletion {
                // Checked here: put back the due date it had, as the web does.
                todo.dueDate = saved
            } else if let recurrence = todo.recurrence, let anchor = todo.dueDate {
                // Checked on another device: no saved date, so step back one
                // occurrence on the repeat's day.
                todo.dueDate = RecurrenceHelper.previousDueDate(recurrence, from: anchor)
            }
            todo.dueDateBeforeCompletion = nil
            todo.completedAt = nil
            todo.markModified()
            return
        }
        // Optimistic recurrence advance: completing a repeating todo rolls its
        // dueDate forward to the next future occurrence, stamps completedAt, and
        // keeps the completion flag clear, so it counts as done until local
        // midnight and then comes back on its own. Mirrors the
        // server's canonical advance in updateTodo / syncTodos.
        if !todo.isCompleted,
           let stored = todo.recurrence,
           let anchor = todo.dueDate {
            let now = Date()
            // Record the repeat's day (a repeat stored without one takes its
            // due date's), as the server does when it rolls a repeat forward.
            let recurrence = RecurrenceHelper.withRepeatDay(stored, dueDate: anchor)
            todo.recurrence = recurrence
            todo.dueDateBeforeCompletion = anchor
            let nextDue = DueDay.normalize(
                RecurrenceHelper.nextDueDate(recurrence, from: anchor, now: now, timeZone: .current)
            )
            todo.dueDate = nextDue
            todo.completedAt = now
            // Completing a pinned todo unpins it — matches the server-side
            // clear in updateTodo / syncTodos.
            todo.pinned = false
            // The new occurrence is placed by its due date's distance, per
            // the settled recurrence heuristic — then ages normally
            // afterward. Matches the server's canonical advance.
            let placement = RecurrenceHelper.placement(forDueDate: nextDue, now: now, timeZone: .current)
            let targetKind = SystemListKind(rawValue: placement.rawValue)
            if let placedList = lists.first(where: { $0.systemKind == targetKind }) {
                todo.listKey = placedList.id
                todo.listEnteredAt = now
            }
            todo.markModified()
            return
        }
        if todo.isCompleted {
            // Unchecking: move to end of the incomplete top-level list so it
            // doesn't snap back to its original position. Scoped to top-level
            // siblings in the *same list* — positions are only meaningfully
            // ordered within a list, so pulling in another list's siblings
            // here would land the todo at some arbitrary spot relative to its
            // own list once re-sorted (`pageTodos` scopes by `listId`).
            let incompleteTodos = allTodos
                .filter {
                    !$0.isSoftDeleted && !$0.isEffectivelyCompleted && $0.parentId == nil
                        && $0.id != todo.id && $0.listKey == todo.listKey
                }
                .sorted { $0.position < $1.position }
            todo.position = generateKeyBetween(incompleteTodos.last?.position, nil)
        }
        // Completing a pinned todo unpins it — matches the server-side clear.
        if !todo.isCompleted && todo.pinned {
            todo.pinned = false
        }
        todo.isCompleted.toggle()
        todo.markModified()
        // Completion cascade: a parent is a master switch over its subtasks.
        // Checking completes them all; unchecking reopens them. A todo with
        // subtasks never recurs, so only this plain path reaches children.
        let newCompleted = todo.isCompleted
        for child in allTodos where child.parentId == todo.id && !child.isSoftDeleted {
            if child.isCompleted != newCompleted {
                child.isCompleted = newCompleted
                child.markModified()
            }
        }
    }
}
