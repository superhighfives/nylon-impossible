import Foundation
import Testing
@testable import Nylon_Impossible

/// Runs `SyncMerge.takesServerCopy` against src/shared/src/sync-merge-fixtures.json,
/// the same file the API's sync-merge test loads, so the iPhone keeps the
/// copy the rule says.
@Suite("SyncMerge")
struct SyncMergeTests {
    struct Fixture: Decodable, CustomTestStringConvertible {
        struct Local: Decodable {
            let updatedAt: String
            let synced: Bool
        }
        let name: String
        let local: Local
        let remote: String
        let takes: Bool

        var testDescription: String { name }
    }

    private struct FixtureFile: Decodable {
        let cases: [Fixture]
    }

    private final class BundleToken {}

    static let fixtures: [Fixture] = {
        guard let url = Bundle(for: BundleToken.self)
            .url(forResource: "sync-merge-fixtures", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let file = try? JSONDecoder().decode(FixtureFile.self, from: data) else {
            return []
        }
        return file.cases
    }()

    private static func date(_ iso: String) throws -> Date {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return try #require(formatter.date(from: iso))
    }

    @Test("Loads the shared fixtures")
    func loadsFixtures() {
        #expect(Self.fixtures.count >= 8)
    }

    @Test("Matches the shared fixtures", arguments: fixtures)
    func matchesFixture(_ fixture: Fixture) throws {
        let takes = SyncMerge.takesServerCopy(
            localUpdatedAt: try Self.date(fixture.local.updatedAt),
            synced: fixture.local.synced,
            remoteUpdatedAt: try Self.date(fixture.remote)
        )
        #expect(takes == fixture.takes)
    }
}
