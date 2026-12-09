import Testing
import Foundation
import SwiftData
@testable import Nylon_Impossible

/// Runs `ListOrder.moves` against src/shared/src/list-order-fixtures.json,
/// the same file the web's list-order test loads, so a drag writes the same
/// positions on both.
@Suite("ListOrder")
struct ListOrderTests {
    struct Fixture: Decodable, CustomTestStringConvertible {
        struct Positioned: Decodable {
            let id: String
            let position: String
        }
        let name: String
        let lists: [Positioned]
        let id: String
        let to: Int
        let expected: [Positioned]

        var testDescription: String { name }
    }

    private struct FixtureFile: Decodable {
        let cases: [Fixture]
    }

    private final class BundleToken {}

    static let fixtures: [Fixture] = {
        guard let url = Bundle(for: BundleToken.self)
            .url(forResource: "list-order-fixtures", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let file = try? JSONDecoder().decode(FixtureFile.self, from: data) else {
            return []
        }
        return file.cases
    }()

    @Test("Loads the shared fixtures")
    func loadsFixtures() {
        #expect(Self.fixtures.count >= 10)
    }

    @Test("Matches the shared fixtures", arguments: fixtures)
    func matchesFixture(_ fixture: Fixture) {
        let moves = ListOrder.moves(fixture.lists.map { ($0.id, $0.position) }, id: fixture.id, to: fixture.to)
        #expect(moves == fixture.expected.map { ListOrder.Move(id: $0.id, position: $0.position) })
    }

    @Test("A drag between two lists that share a position saves every list that changes")
    @MainActor
    func reorderBetweenTiedLists() async throws {
        let home = TodoListModel(id: "home", userId: "u", name: "Home", position: "a0")
        let work = TodoListModel(id: "work", userId: "u", name: "Work", position: "a1")
        let trip = TodoListModel(id: "trip", userId: "u", name: "Trip", position: "a2")
        let gym = TodoListModel(id: "gym", userId: "u", name: "Gym", position: "a2")
        let api = MockAPIService()

        try await TodoViewModel().reorderList(home, to: 2, among: [home, work, trip, gym], apiService: api)

        #expect(api.updateListCalls.map(\.id) == ["work", "trip", "home", "gym"])
        let order = [home, work, trip, gym].sorted { $0.position < $1.position }.map(\.id)
        #expect(order == ["work", "trip", "home", "gym"])
        #expect(Set([home, work, trip, gym].map(\.position)).count == 4)
    }

    @Test("A drag between distinct neighbours saves only the moved list")
    @MainActor
    func reorderBetweenDistinctLists() async throws {
        let home = TodoListModel(id: "home", userId: "u", name: "Home", position: "a0")
        let work = TodoListModel(id: "work", userId: "u", name: "Work", position: "a1")
        let trip = TodoListModel(id: "trip", userId: "u", name: "Trip", position: "a2")
        let api = MockAPIService()

        try await TodoViewModel().reorderList(trip, to: 0, among: [home, work, trip], apiService: api)

        #expect(api.updateListCalls.map(\.id) == ["trip"])
        #expect(trip.position < home.position)
    }
}
