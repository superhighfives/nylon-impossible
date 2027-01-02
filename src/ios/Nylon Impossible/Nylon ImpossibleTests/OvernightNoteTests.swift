import Foundation
import Testing
@testable import Nylon_Impossible

@Suite("Overnight note: lastSweep decode")
struct LastSweepDecodeTests {
    private func decode(_ lastSweep: String?) throws -> APIUser {
        let field = lastSweep.map { #","lastSweep":\#($0)"# } ?? ""
        let json = """
        {"id":"u","email":"a@b.c","theme":"dark","timezone":"Europe/Lisbon",
         "createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z"\(field)}
        """
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(APIUser.self, from: Data(json.utf8))
    }

    @Test("Reads the sweep, keeping `at` exactly as sent")
    func readsSweep() throws {
        let user = try decode(#"{"at":"2026-10-20T07:00:03.120Z","movedToThisWeek":2,"movedToSomeday":1}"#)
        let sweep = try #require(user.lastSweep)
        #expect(sweep.atString == "2026-10-20T07:00:03.120Z")
        #expect(sweep.movedToThisWeek == 2)
        #expect(sweep.movedToSomeday == 1)
        #expect(abs(sweep.at.timeIntervalSince1970 - 1_792_479_603.12) < 0.01)
    }

    @Test("Reads `at` without fractional seconds")
    func readsWholeSeconds() throws {
        let user = try decode(#"{"at":"2026-10-20T07:00:03Z","movedToThisWeek":0,"movedToSomeday":3}"#)
        #expect(user.lastSweep?.movedToSomeday == 3)
    }

    @Test("An older server that leaves it out still decodes")
    func absent() throws {
        let user = try decode(nil)
        #expect(user.lastSweep == nil)
        #expect(user.theme == "dark")
        #expect(user.timezone == "Europe/Lisbon")
    }

    @Test("null means no sweep")
    func null() throws {
        #expect(try decode("null").lastSweep == nil)
    }

    @Test("A malformed sweep is dropped, not the whole user")
    func malformed() throws {
        let user = try decode(#"{"at":"last tuesday","movedToThisWeek":2,"movedToSomeday":0}"#)
        #expect(user.lastSweep == nil)
        #expect(user.theme == "dark")
    }

    @Test("Round-trips through encoding")
    func roundTrip() throws {
        let user = try decode(#"{"at":"2026-10-20T07:00:03.120Z","movedToThisWeek":2,"movedToSomeday":1}"#)
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let again = try decoder.decode(APIUser.self, from: encoder.encode(user))
        #expect(again.lastSweep == user.lastSweep)
    }
}

@Suite("Overnight note: copy")
struct OvernightCopyTests {
    @Test("This week only")
    func weekOnly() {
        #expect(OvernightNote.text(movedToThisWeek: 2, movedToSomeday: 0) == "2 moved to this week overnight")
    }

    @Test("Both")
    func both() {
        #expect(OvernightNote.text(movedToThisWeek: 2, movedToSomeday: 1) == "2 moved to this week, 1 to someday overnight")
    }

    @Test("Someday only")
    func somedayOnly() {
        #expect(OvernightNote.text(movedToThisWeek: 0, movedToSomeday: 1) == "1 moved to someday overnight")
    }

    @Test("Nothing moved, nothing to say")
    func nothing() {
        #expect(OvernightNote.text(movedToThisWeek: 0, movedToSomeday: 0) == nil)
    }

    @Test("The short form is the count, or the total when both lists got some")
    func shortForm() {
        #expect(OvernightNote.line(movedToThisWeek: 4, movedToSomeday: 0)?.short == "4 moved")
        #expect(OvernightNote.line(movedToThisWeek: 12, movedToSomeday: 0)?.short == "12 moved")
        #expect(OvernightNote.line(movedToThisWeek: 0, movedToSomeday: 1)?.short == "1 moved")
        #expect(OvernightNote.line(movedToThisWeek: 2, movedToSomeday: 1)?.short == "3 moved")
        #expect(OvernightNote.line(movedToThisWeek: 0, movedToSomeday: 0) == nil)
    }
}

@Suite("Overnight note: is it today?")
struct OvernightDayTests {
    private func date(_ iso: String) -> Date {
        ISO8601DateFormatter().date(from: iso)!
    }

    private func zone(_ id: String) -> TimeZone { TimeZone(identifier: id)! }

    @Test("Midnight in Los Angeles is still that day there")
    func losAngeles() {
        // 07:00Z is 00:00 PDT on the 20th; 15:00Z is 08:00 PDT the same day.
        #expect(OvernightNote.isToday(date("2026-10-20T07:00:00Z"), now: date("2026-10-20T15:00:00Z"), timeZone: zone("America/Los_Angeles")))
    }

    @Test("The same instants are different days in Tokyo")
    func tokyo() {
        // 16:00 on the 20th and 00:00 on the 21st, JST.
        #expect(!OvernightNote.isToday(date("2026-10-20T07:00:00Z"), now: date("2026-10-20T15:00:00Z"), timeZone: zone("Asia/Tokyo")))
    }

    @Test("Different UTC days can be the same local day")
    func acrossUTCMidnight() {
        let at = date("2026-10-20T23:30:00Z")
        let now = date("2026-10-21T01:00:00Z")
        #expect(!OvernightNote.isToday(at, now: now, timeZone: zone("UTC")))
        #expect(OvernightNote.isToday(at, now: now, timeZone: zone("America/New_York")))
    }

    @Test("Yesterday's sweep doesn't show")
    func yesterday() {
        let sweep = LastSweep(at: date("2026-10-19T07:00:00Z"), movedToThisWeek: 2, movedToSomeday: 0)
        #expect(OvernightNote.visibleLine(sweep, now: date("2026-10-20T15:00:00Z"), timeZone: zone("America/Los_Angeles"), dismissedAt: nil) == nil)
    }

    @Test("Today's sweep shows")
    func today() {
        let sweep = LastSweep(at: date("2026-10-20T07:00:00Z"), movedToThisWeek: 2, movedToSomeday: 1)
        #expect(OvernightNote.visibleLine(sweep, now: date("2026-10-20T15:00:00Z"), timeZone: zone("America/Los_Angeles"), dismissedAt: nil)
            == OvernightNote.Line(text: "2 moved to this week, 1 to someday overnight", short: "3 moved"))
    }

    @Test("A sweep that moved nothing doesn't show")
    func movedNothing() {
        let sweep = LastSweep(at: date("2026-10-20T07:00:00Z"), movedToThisWeek: 0, movedToSomeday: 0)
        #expect(OvernightNote.visibleLine(sweep, now: date("2026-10-20T15:00:00Z"), timeZone: zone("UTC"), dismissedAt: nil) == nil)
    }

    @Test("An unknown zone name falls back to the device's")
    func unknownZone() {
        #expect(OvernightNote.timeZone(named: "Mars/Olympus_Mons") == .autoupdatingCurrent)
        #expect(OvernightNote.timeZone(named: "Asia/Tokyo").identifier == "Asia/Tokyo")
    }
}

@Suite("Overnight note: dismissal")
struct OvernightDismissalTests {
    private func store() -> OvernightDismissal {
        let suite = "overnight-tests-\(UUID().uuidString)"
        return OvernightDismissal(defaults: UserDefaults(suiteName: suite)!)
    }

    /// What `@AppStorage(OvernightDismissal.key)` holds.
    private func dismissedAt(_ dismissal: OvernightDismissal) -> String? {
        dismissal.defaults.string(forKey: OvernightDismissal.key)
    }

    /// ContentView's dismiss, which writes this value through `@AppStorage`.
    private func dismiss(_ sweep: LastSweep, in dismissal: OvernightDismissal) {
        dismissal.defaults.set(OvernightDismissal.value(for: sweep), forKey: OvernightDismissal.key)
    }

    private let now = ISO8601DateFormatter().date(from: "2026-10-20T15:00:00Z")!
    private let utc = TimeZone(identifier: "UTC")!

    @Test("Dismissing hides that sweep")
    func hides() {
        let dismissal = store()
        let sweep = LastSweep(at: now.addingTimeInterval(-3600), atString: "2026-10-20T14:00:00.000Z", movedToThisWeek: 2, movedToSomeday: 0)
        #expect(OvernightNote.visibleLine(sweep, now: now, timeZone: utc, dismissedAt: dismissedAt(dismissal)) != nil)
        dismiss(sweep, in: dismissal)
        #expect(dismissedAt(dismissal) == "2026-10-20T14:00:00.000Z")
        #expect(OvernightNote.visibleLine(sweep, now: now, timeZone: utc, dismissedAt: dismissedAt(dismissal)) == nil)
    }

    @Test("The next sweep shows again")
    func nextSweep() {
        let dismissal = store()
        let first = LastSweep(at: now.addingTimeInterval(-3600), atString: "2026-10-20T14:00:00.000Z", movedToThisWeek: 2, movedToSomeday: 0)
        dismiss(first, in: dismissal)
        let second = LastSweep(at: now.addingTimeInterval(-60), atString: "2026-10-20T14:59:00.000Z", movedToThisWeek: 0, movedToSomeday: 1)
        #expect(OvernightNote.visibleLine(second, now: now, timeZone: utc, dismissedAt: dismissedAt(dismissal))?.text == "1 moved to someday overnight")
    }

    @Test("Clear forgets the dismissal")
    func clears() {
        let dismissal = store()
        dismiss(LastSweep(at: now, movedToThisWeek: 1, movedToSomeday: 0), in: dismissal)
        dismissal.clear()
        #expect(dismissedAt(dismissal) == nil)
    }
}

@MainActor
@Suite("Overnight note: preferences")
struct OvernightPreferencesTests {
    private let sweep = LastSweep(at: Date(), atString: "2026-10-20T07:00:00.000Z", movedToThisWeek: 2, movedToSomeday: 1)

    private func user(_ sweep: LastSweep?) -> APIUser {
        APIUser(
            id: "u", email: "a@b.c", theme: "system", timezone: "UTC", timezoneAuto: false,
            lastSweep: sweep, createdAt: Date(), updatedAt: Date()
        )
    }

    @Test("Fetching reads the sweep")
    func fetch() async {
        let api = MockAPIService()
        api.getMeResponse = user(sweep)
        let preferences = UserPreferencesService(apiService: api)
        await preferences.fetchPreferences()
        #expect(preferences.lastSweep == sweep)
    }

    @Test("A PATCH response without the sweep doesn't clear it")
    func patchKeepsSweep() async {
        let api = MockAPIService()
        api.getMeResponse = user(sweep)
        let preferences = UserPreferencesService(apiService: api)
        await preferences.fetchPreferences()
        api.updateMeResponse = user(nil)
        await preferences.setTheme("dark")
        #expect(preferences.lastSweep == sweep)
    }

    @Test("Coming back to the foreground picks up a new sweep")
    func refresh() async {
        let api = MockAPIService()
        api.getMeResponse = user(nil)
        let preferences = UserPreferencesService(apiService: api)
        await preferences.fetchPreferences()
        #expect(preferences.lastSweep == nil)
        api.getMeResponse = user(sweep)
        await preferences.refreshLastSweep()
        #expect(preferences.lastSweep == sweep)
    }

    @Test("Refresh does nothing before the first load")
    func refreshBeforeLoad() async {
        let api = MockAPIService()
        api.getMeResponse = user(sweep)
        let preferences = UserPreferencesService(apiService: api)
        await preferences.refreshLastSweep()
        #expect(preferences.lastSweep == nil)
    }

    @Test("Signing out forgets it")
    func reset() async {
        let api = MockAPIService()
        api.getMeResponse = user(sweep)
        let preferences = UserPreferencesService(apiService: api)
        await preferences.fetchPreferences()
        preferences.resetLocalState()
        #expect(preferences.lastSweep == nil)
    }

    @Test("A cached sweep and zone are there at launch, before the fetch")
    func cachedAtLaunch() async throws {
        let suite = "OvernightPreferencesTests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }

        let api = MockAPIService()
        api.getMeResponse = APIUser(
            id: "u", email: "a@b.c", theme: "system", timezone: "America/Los_Angeles", timezoneAuto: false,
            lastSweep: sweep, createdAt: Date(), updatedAt: Date()
        )
        await UserPreferencesService(apiService: api, cache: defaults).fetchPreferences()

        let relaunched = UserPreferencesService(apiService: api, cache: defaults)
        #expect(relaunched.lastSweep?.atString == sweep.atString)
        #expect(relaunched.lastSweep?.movedToThisWeek == 2)
        #expect(relaunched.timezone == "America/Los_Angeles")

        relaunched.resetLocalState()
        #expect(UserPreferencesService(apiService: api, cache: defaults).lastSweep == nil)
    }

    @Test("A cached sweep that no longer decodes is ignored")
    func undecodableCache() throws {
        let suite = "OvernightPreferencesTests.\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }

        defaults.set(Data("not a sweep".utf8), forKey: UserPreferencesService.cachedSweepKey)
        #expect(UserPreferencesService(apiService: MockAPIService(), cache: defaults).lastSweep == nil)
    }
}
