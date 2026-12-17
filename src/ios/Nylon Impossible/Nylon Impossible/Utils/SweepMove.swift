//
//  SweepMove.swift
//  Nylon Impossible
//
//  When the list sweep moves a todo to the next list, and what its row's
//  meta line says about it: "Moves tomorrow" and "Moves tonight" in This
//  week, "Moves in under 12 hours" down to "Moves in under 1 hour" in Today.
//  The port of src/shared/src/sweep-move.ts; both check
//  sweep-move-fixtures.json, so the web and the iPhone say the same thing
//  about a todo. Read the TypeScript for the sweep's rules.
//

import Foundation

enum SweepMove {
    /// The two lists the sweep moves todos out of.
    enum List: Sendable {
        case today, thisWeek

        /// The time list's sweep, or nil for Someday, which never moves.
        init?(_ kind: SystemListKind) {
            switch kind {
            case .today: self = .today
            case .thisWeek: self = .thisWeek
            case .someday: return nil
            }
        }
    }

    private static let hour: TimeInterval = 3600
    private static let day: TimeInterval = 24 * hour
    /// Today's steps, in hours left: "Moves in under 1 hour" first.
    private static let todaySteps: [Int] = [1, 3, 6, 12]

    private static func calendar(_ timeZone: TimeZone) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        return calendar
    }

    /// If `hour` (a whole UTC hour) is the sweep's tick, its local day being
    /// a different one from an hour before, the instant that day began.
    private static func dayStartAtTick(_ hour: Date, _ calendar: Calendar) -> Date? {
        guard !calendar.isDate(hour, inSameDayAs: hour.addingTimeInterval(-Self.hour)) else { return nil }
        let minute = calendar.component(.minute, from: hour)
        return hour.addingTimeInterval(-TimeInterval(minute) * 60)
    }

    /// The sweep tick that will move the todo out of `list`, or nil with no
    /// entry time or an unknown zone (`timeZone` nil), which is never swept.
    static func moveAt(_ list: List?, listEnteredAt: Date?, timeZone: TimeZone?) -> Date? {
        guard let list, let listEnteredAt, let timeZone else { return nil }
        let calendar = calendar(timeZone)
        let entered = listEnteredAt.timeIntervalSince1970
        // No tick before these can move it: Today's midnight is at or before
        // its tick, and This week's 7 days are strict.
        var hour = switch list {
        case .today: ((entered + day) / Self.hour).rounded(.up) * Self.hour
        case .thisWeek: ((entered + 7 * day) / Self.hour).rounded(.down) * Self.hour + Self.hour
        }
        // Three days of hours: Today's 24 hours can need two ticks past them.
        for _ in 0..<72 {
            let tick = Date(timeIntervalSince1970: hour)
            if let dayStart = dayStartAtTick(tick, calendar) {
                if list == .thisWeek || entered <= dayStart.timeIntervalSince1970 - day {
                    return tick
                }
            }
            hour += Self.hour
        }
        return nil
    }

    /// The meta line's item for a todo the sweep moves at `moveAt`, or nil.
    /// This week by the user's local days ("Moves tomorrow", then "Moves
    /// tonight"); Today by the hours left, at 12, 6, 3 and 1.
    static func text(_ list: List?, moveAt: Date?, now: Date, timeZone: TimeZone?) -> String? {
        guard let list, let moveAt else { return nil }
        let left = moveAt.timeIntervalSince(now)
        guard left > 0 else { return nil }
        switch list {
        case .today:
            guard let hours = todaySteps.first(where: { left <= TimeInterval($0) * hour }) else { return nil }
            return "Moves in under \(hours) \(hours == 1 ? "hour" : "hours")"
        case .thisWeek:
            guard let timeZone else { return nil }
            let calendar = calendar(timeZone)
            let days = calendar.dateComponents(
                [.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: moveAt)
            ).day ?? 0
            // 0 is the hour after midnight where the tick comes later (00:30
            // in a half-hour zone): still tonight's move.
            if days <= 1 { return "Moves tonight" }
            if days == 2 { return "Moves tomorrow" }
            return nil
        }
    }

    /// Every instant at which `text` changes, in order, ending at `moveAt`,
    /// so a row can update on its own at the next one.
    static func steps(_ list: List?, moveAt: Date?, timeZone: TimeZone?) -> [Date] {
        guard let list, let moveAt else { return [] }
        switch list {
        case .today:
            return todaySteps.reversed().map { moveAt.addingTimeInterval(-TimeInterval($0) * hour) } + [moveAt]
        case .thisWeek:
            guard let timeZone else { return [] }
            let calendar = calendar(timeZone)
            // The starts of the two local days before the move's.
            var starts: [Date] = []
            var tick = moveAt.addingTimeInterval(-hour)
            for _ in 0..<72 where starts.count < 2 {
                if let dayStart = dayStartAtTick(tick, calendar) { starts.insert(dayStart, at: 0) }
                tick = tick.addingTimeInterval(-hour)
            }
            return starts + [moveAt]
        }
    }
}
