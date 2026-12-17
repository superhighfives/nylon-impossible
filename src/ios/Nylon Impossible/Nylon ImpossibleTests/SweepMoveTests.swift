import Foundation
import SwiftData
import Testing
@testable import Nylon_Impossible

/// Runs `SweepMove` against src/shared/src/sweep-move-fixtures.json, the same
/// file the web's sweep-move test loads (and the API's sweep test runs the
/// sweep against), so both say the same thing about a todo. Then the row's
/// meta line.
@Suite("SweepMove")
struct SweepMoveTests {
    struct Fixture: Decodable, CustomTestStringConvertible {
        struct Text: Decodable {
            let now: String
            let text: String?
        }

        let name: String
        let list: String?
        let timeZone: String
        let enteredAt: String?
        let moveAt: String?
        let steps: [String]
        let texts: [Text]

        var testDescription: String { name }
    }

    private struct FixtureFile: Decodable {
        let cases: [Fixture]
    }

    private final class BundleToken {}

    static let fixtures: [Fixture] = {
        guard let url = Bundle(for: BundleToken.self)
            .url(forResource: "sweep-move-fixtures", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let file = try? JSONDecoder().decode(FixtureFile.self, from: data) else {
            return []
        }
        return file.cases
    }()

    private static func date(_ iso: String) -> Date? {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.date(from: iso)
    }

    private static func iso(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: date)
    }

    private static func list(_ raw: String?) -> SweepMove.List? {
        switch raw {
        case "today": .today
        case "thisWeek": .thisWeek
        default: nil
        }
    }

    @Test("Loads the shared fixtures")
    func loadsFixtures() {
        #expect(Self.fixtures.count >= 17)
    }

    @Test("Matches the shared fixtures", arguments: fixtures)
    func matchesFixture(_ fixture: Fixture) {
        let list = Self.list(fixture.list)
        let zone = TimeZone(identifier: fixture.timeZone)
        let moveAt = SweepMove.moveAt(list, listEnteredAt: fixture.enteredAt.flatMap(Self.date), timeZone: zone)
        #expect(moveAt.map(Self.iso) == fixture.moveAt)
        #expect(SweepMove.steps(list, moveAt: moveAt, timeZone: zone).map(Self.iso) == fixture.steps)
        for text in fixture.texts {
            let now = Self.date(text.now)!
            #expect(SweepMove.text(list, moveAt: moveAt, now: now, timeZone: zone) == text.text, "\(text.now)")
        }
    }

    // MARK: The row's meta line

    private static let utc = TimeZone(identifier: "UTC")!
    /// Wednesday, June 17 2026, 23:15 UTC.
    private static let now = date("2026-06-17T23:15:00.000Z")!

    private func todo(entered: String, done: Bool = false) -> TodoItem {
        let todo = TodoItem(title: "Renew passport", userId: "u")
        todo.listEnteredAt = Self.date(entered)
        todo.isCompleted = done
        todo.pinned = true
        return todo
    }

    @Test("A This week row ends its meta line with Moves tonight, and VoiceOver hears it")
    func weekRow() {
        // In This week since Jun 10, 12:00: the sweep moves it at midnight.
        let parts = TodoRow.metaParts(
            for: todo(entered: "2026-06-10T12:00:00.000Z"), subtasks: [], sweepList: .thisWeek, timeZone: Self.utc, now: Self.now
        )
        #expect(parts == [.pinned, .moves("Moves tonight")])
        #expect(TodoMeta.accessibilityText(parts) == "Pinned, Moves tonight")
        #expect(TodoRowAccessibility.value(parts: parts, isChecked: false).contains("Moves tonight"))
    }

    @Test("A Today row says Moves in under 1 hour in its last hour")
    func todayRow() {
        let parts = TodoRow.metaParts(
            for: todo(entered: "2026-06-16T04:00:00.000Z"), subtasks: [], sweepList: .today, timeZone: Self.utc, now: Self.now
        )
        #expect(parts.last == .moves("Moves in under 1 hour"))
    }

    @Test("Outside the window, in Someday or your lists, or done: nothing")
    func noItem() {
        let old = "2026-06-01T00:00:00.000Z"
        let cases: [(TodoItem, SweepMove.List?)] = [
            (todo(entered: "2026-06-13T12:00:00.000Z"), .thisWeek),
            (todo(entered: "2026-06-17T08:00:00.000Z"), .today),
            (todo(entered: old), nil),
            (todo(entered: "2026-06-10T12:00:00.000Z", done: true), .thisWeek),
        ]
        for (todo, list) in cases {
            let parts = TodoRow.metaParts(for: todo, subtasks: [], sweepList: list, timeZone: Self.utc, now: Self.now)
            #expect(parts == [.pinned])
        }
    }

    @Test("An unknown zone is never swept, so the row says nothing")
    func unknownZone() {
        let parts = TodoRow.metaParts(
            for: todo(entered: "2026-06-10T12:00:00.000Z"), subtasks: [], sweepList: .thisWeek, timeZone: nil, now: Self.now
        )
        #expect(parts == [.pinned])
    }
}
