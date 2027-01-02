import Foundation
import SwiftData
import Testing
@testable import Nylon_Impossible

@Suite("Row meta and date words")
struct TodoMetaTests {
    private static let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        calendar.locale = Locale(identifier: "en_US_POSIX")
        return calendar
    }()
    private static let locale = Locale(identifier: "en_US_POSIX")
    /// Groups thousands with a comma, as "1,240 words" expects.
    private static let enUS = Locale(identifier: "en_US")
    /// Sunday, October 18 2026, midday UTC.
    private static let now = Date(timeIntervalSince1970: 1_792_324_800)

    private func day(_ offset: Int) -> Date {
        DueLabel.inDays(offset, now: Self.now, calendar: Self.calendar)
    }

    private func label(_ offset: Int) -> (text: String, overdue: Bool) {
        DueLabel.text(for: day(offset), now: Self.now, calendar: Self.calendar, locale: Self.locale)
    }

    @Test("now is a Sunday")
    func fixture() {
        #expect(Self.calendar.component(.weekday, from: Self.now) == 1)
    }

    @Test("due labels: Today, Tomorrow, weekday, month day")
    func dueLabels() {
        #expect(label(0).text == "Today")
        #expect(label(1).text == "Tomorrow")
        #expect(label(5).text == "Fri")
        #expect(label(6).text == "Sat")
        #expect(label(12).text == "Oct 30")
        #expect(label(0).overdue == false)
    }

    @Test("overdue labels count days and read red")
    func overdueLabels() {
        #expect(label(-1).text == "1 day overdue")
        #expect(label(-4).text == "4 days overdue")
        #expect(label(-4).overdue)
    }

    @Test("a date in another year carries the year")
    func otherYear() {
        #expect(label(90).text == "Jan 16, 2027")
    }

    /// Mirrors the web's `dueLabel` cases in model.test.ts.
    @Test("across New Year: the year on dates, never on relative days")
    func newYear() {
        // Monday 28 December 2026, 20:00 UTC.
        let lateDecember = Date(timeIntervalSince1970: 1_798_488_000)
        let newYearsEve = Date(timeIntervalSince1970: 1_798_747_200)
        func text(_ key: String, now: Date) -> String {
            let due = ISO8601DateFormatter().date(from: "\(key)T00:00:00Z")!
            return DueLabel.text(for: due, now: now, calendar: Self.calendar, locale: Self.locale).text
        }
        #expect(text("2027-01-05", now: lateDecember) == "Jan 5, 2027")
        #expect(text("2027-01-01", now: lateDecember) == "Fri")
        #expect(text("2027-01-01", now: newYearsEve) == "Tomorrow")
        #expect(text("2026-12-31", now: Self.now) == "Dec 31")
    }

    @Test("composer chip copy")
    func chip() {
        #expect(DueLabel.chip(for: day(5), now: Self.now, calendar: Self.calendar) == "Due Fri")
        #expect(DueLabel.chip(for: day(1), now: Self.now, calendar: Self.calendar) == "Due tomorrow")
    }

    @Test("the detail's Due chip says Due, except when overdue")
    func detail() {
        func detail(_ days: Int) -> String { DueLabel.detail(for: day(days), now: Self.now, calendar: Self.calendar) }
        #expect(detail(0) == "Due today")
        #expect(detail(1) == "Due tomorrow")
        #expect(detail(5) == "Due Fri")
        #expect(detail(-3) == "3 days overdue")
    }

    @Test("upcoming weekday skips today, like the typed-date parser")
    func upcoming() {
        // Friday from Sunday is five days out; Sunday from Sunday is a week.
        #expect(DueLabel.upcoming(weekday: 6, now: Self.now, calendar: Self.calendar) == day(5))
        #expect(DueLabel.upcoming(weekday: 1, now: Self.now, calendar: Self.calendar) == day(7))
        // "Next week" is the Monday after today.
        #expect(DueLabel.upcoming(weekday: 2, now: Self.now, calendar: Self.calendar) == day(1))
    }

    @Test("meta parts appear only when set, in spec order")
    func partsOrder() {
        let todo = TodoItem(title: "Plan Lisbon trip")
        todo.pinned = true
        todo.dueDate = day(5)
        todo.recurrence = Recurrence(frequency: .weekly)
        todo.itemNotes = "Flights land Thursday"
        todo.pendingUrls = ["https://www.visitlisboa.com/tram-28"]
        let done = TodoItem(title: "Book flights")
        done.isCompleted = true
        let open = TodoItem(title: "Find an apartment")

        let parts = TodoMeta.parts(
            for: todo, subtasks: [done, open], now: Self.now, calendar: Self.calendar, locale: Self.locale
        )
        #expect(parts == [
            .pinned,
            .due("Fri", overdue: false),
            .repeats("Weekly"),
            .subtasks(done: 1, total: 2),
            .notes(words: 3),
            .link("visitlisboa.com")
        ])
    }

    @Test("the first link's domain, and how many more there are")
    func linkCount() {
        let todo = TodoItem(title: "Plan Lisbon trip")
        todo.pendingUrls = ["https://www.visitlisboa.com/tram-28", "https://example.com", "https://example.org"]
        let parts = TodoMeta.parts(for: todo, subtasks: [])
        #expect(parts == [.link("visitlisboa.com", more: 2)])
        #expect(TodoMeta.accessibilityText(parts) == "Link to visitlisboa.com and 2 more")
    }

    @Test("a bare todo has no meta line; blank notes don't count")
    func emptyParts() {
        let todo = TodoItem(title: "Read Piranesi")
        todo.itemNotes = "   \n"
        #expect(TodoMeta.parts(for: todo, subtasks: []).isEmpty)
    }

    // The same cases as the web's word-count.test.ts and model.test.ts.
    @Test("note word counts", arguments: [
        ("Spare", 1),
        ("Spare set is in the blue bowl", 7),
        ("  Spare set\n\n  is in the bowl \t", 6),
        ("**Bold** - [link](https://example.com/a b)", 4),
        ("one\u{00A0}two\u{3000}three", 3),
        ("", 0),
        ("  \n\t ", 0),
    ])
    func noteWords(text: String, words: Int) {
        #expect(NoteLength.words(text) == words)
    }

    @Test("notes read as their length, in full and grouped", arguments: [
        ("Spare", "1 word"),
        ("Spare set is in the blue bowl", "7 words"),
        ("  Spare set\n\n  is in the bowl \t", "6 words"),
        (Array(repeating: "word", count: 1240).joined(separator: " "), "1,240 words"),
    ])
    func notesPart(notes: String, text: String) {
        let todo = TodoItem(title: "Check keys")
        todo.itemNotes = notes
        let parts = TodoMeta.parts(for: todo, subtasks: [])
        guard case .notes(let words) = parts.first, parts.count == 1 else {
            Issue.record("expected one notes part, got \(parts)")
            return
        }
        #expect(NoteLength.label(words, locale: Self.enUS) == text)
        #expect(TodoMeta.accessibilityText(parts, locale: Self.enUS) == "Notes, \(text)")
    }

    @Test("deleted subtasks drop out of n/m")
    func deletedSubtasks() {
        let todo = TodoItem(title: "Parent")
        let gone = TodoItem(title: "Gone")
        gone.isSoftDeleted = true
        let kept = TodoItem(title: "Kept")
        #expect(TodoMeta.parts(for: todo, subtasks: [gone, kept]) == [.subtasks(done: 0, total: 1)])
    }

    @Test("day labels for the Done history and footer")
    func dayLabels() {
        let yesterday = Self.calendar.date(byAdding: .day, value: -1, to: Self.now)!
        let lastWeek = Self.calendar.date(byAdding: .day, value: -3, to: Self.now)!
        let older = Self.calendar.date(byAdding: .day, value: -6 - 7, to: Self.now)!
        #expect(DayLabel.text(Self.now, now: Self.now, calendar: Self.calendar, locale: Self.locale) == "Today")
        #expect(DayLabel.text(yesterday, now: Self.now, calendar: Self.calendar, locale: Self.locale) == "Yesterday")
        #expect(DayLabel.text(lastWeek, now: Self.now, calendar: Self.calendar, locale: Self.locale) == "Thursday")
        #expect(DayLabel.text(older, now: Self.now, calendar: Self.calendar, locale: Self.locale) == "Oct 5")
        #expect(
            DayLabel.footer(created: older, edited: Self.now, now: Self.now, calendar: Self.calendar, locale: Self.locale)
                == "Created Oct 5 · Edited today"
        )
    }

    @Test("link domains drop www")
    func domains() {
        #expect(LinkLabel.domain("https://www.theperfectloaf.com/x") == "theperfectloaf.com")
        #expect(LinkLabel.domain("not a url") == nil)
    }

    @Test("masthead copy pluralises")
    func mastheadCopy() {
        #expect(MastheadCopy.todos(1) == "1 todo")
        #expect(MastheadCopy.todos(4) == "4 todos")
        #expect(MastheadCopy.lists(count: 2) == "2 lists · never age")
        #expect(MastheadCopy.today(count: 4, now: Self.now, locale: Self.locale) == "Sunday, October 18 · 4 todos")
    }

    @Test("A todo that was never inserted isn't gone; a deleted one is")
    func isGoneSeparatesUninsertedFromDeleted() throws {
        let loose = TodoItem(title: "Loose")
        #expect(!loose.isGone)

        let container = try ModelContainer(
            for: TodoItem.self, TodoUrl.self,
            configurations: ModelConfiguration(isStoredInMemoryOnly: true)
        )
        let context = ModelContext(container)
        let todo = TodoItem(title: "Saved")
        context.insert(todo)
        try context.save()
        #expect(!todo.isGone)

        context.delete(todo)
        #expect(todo.isGone)
        try context.save()
        #expect(todo.isGone)
    }
}

/// Runs `RepeatLabel.text` against src/shared/src/repeat-label-fixtures.json,
/// the file the API's recurrence test checks `repeatLabel` against, so the
/// iPhone and the web name a repeat with the same word.
@Suite("RepeatLabel")
struct RepeatLabelTests {
    struct Fixture: Decodable, CustomTestStringConvertible {
        let frequency: String
        let label: String

        var testDescription: String { frequency }
    }

    private struct FixtureFile: Decodable {
        let cases: [Fixture]
    }

    private final class BundleToken {}

    static let fixtures: [Fixture] = {
        guard let url = Bundle(for: BundleToken.self)
            .url(forResource: "repeat-label-fixtures", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let file = try? JSONDecoder().decode(FixtureFile.self, from: data) else {
            return []
        }
        return file.cases
    }()

    @Test("Loads the shared fixtures")
    func loadsFixtures() {
        #expect(!Self.fixtures.isEmpty, "repeat-label-fixtures.json didn't load from the test bundle")
    }

    @Test("Covers every frequency")
    func coversEveryFrequency() {
        #expect(Set(Self.fixtures.map(\.frequency)) == Set(RecurrenceFrequency.allCases.map(\.rawValue)))
    }

    @Test("Matches the shared fixtures", arguments: fixtures)
    func matchesFixture(_ fixture: Fixture) throws {
        let frequency = try #require(RecurrenceFrequency(rawValue: fixture.frequency))
        #expect(RepeatLabel.text(frequency) == fixture.label)
    }
}

/// Runs `DayLabel.text` against src/shared/src/day-label-fixtures.json, the
/// file the web's dayLabel test reads, so Done's day headers and the detail
/// footer use the same words on the iPhone and the web.
@Suite("DayLabel")
struct DayLabelTests {
    struct Fixture: Decodable, CustomTestStringConvertible {
        let name: String
        let timeZone: String
        let now: String
        let at: String
        let label: String

        var testDescription: String { name }
    }

    private struct FixtureFile: Decodable {
        let cases: [Fixture]
    }

    private final class BundleToken {}

    static let fixtures: [Fixture] = {
        guard let url = Bundle(for: BundleToken.self)
            .url(forResource: "day-label-fixtures", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let file = try? JSONDecoder().decode(FixtureFile.self, from: data) else {
            return []
        }
        return file.cases
    }()

    @Test("Loads the shared fixtures")
    func loadsFixtures() {
        #expect(!Self.fixtures.isEmpty, "day-label-fixtures.json didn't load from the test bundle")
    }

    @Test("Matches the shared fixtures", arguments: fixtures)
    func matchesFixture(_ fixture: Fixture) throws {
        let zone = try #require(TimeZone(identifier: fixture.timeZone))
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let parse = ISO8601DateFormatter()
        let now = try #require(parse.date(from: fixture.now))
        let at = try #require(parse.date(from: fixture.at))
        #expect(
            DayLabel.text(at, now: now, calendar: calendar, locale: Locale(identifier: "en_US")) == fixture.label
        )
    }
}
