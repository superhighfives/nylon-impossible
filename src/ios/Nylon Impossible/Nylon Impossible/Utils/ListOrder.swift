//
//  ListOrder.swift
//  Nylon Impossible
//
//  Swift mirror of `listMoves` in src/shared/src/list-order.ts. Both are
//  tested against src/shared/src/list-order-fixtures.json, so change them
//  together: same rule, same positions.
//

import Foundation

/// Reordering your lists: the positions a drag writes.
enum ListOrder {
    /// A list's new position, as `PATCH /lists/:id` takes it.
    struct Move: Equatable {
        let id: String
        let position: String
    }

    /// The positions that put list `id` at slot `to` among the *other* lists
    /// in `lists` (your lists, in order): one new position between its new
    /// neighbours. Empty when it's already there, or isn't one of `lists`.
    ///
    /// Two lists added on two devices after the same last list share a
    /// position, and there's no key between a tied pair, so then every list
    /// is numbered afresh in the new order, and only the ones whose position
    /// changes are returned.
    static func moves(_ lists: [(id: String, position: String)], id: String, to: Int) -> [Move] {
        guard let from = lists.firstIndex(where: { $0.id == id }) else { return [] }
        var order = lists.filter { $0.id != id }
        let at = min(max(to, 0), order.count)
        if at == from { return [] }
        let prev = at > 0 ? order[at - 1].position : nil
        let next = at < order.count ? order[at].position : nil
        if let prev, let next, prev >= next {
            order.insert(lists[from], at: at)
            var key: String?
            return order.compactMap { list in
                let position = generateKeyBetween(key, nil)
                key = position
                return position == list.position ? nil : Move(id: list.id, position: position)
            }
        }
        return [Move(id: id, position: generateKeyBetween(prev, next))]
    }
}
