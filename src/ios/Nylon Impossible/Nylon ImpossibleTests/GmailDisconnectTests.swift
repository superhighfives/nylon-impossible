import Foundation
import Testing
@testable import Nylon_Impossible

/// Disconnect Gmail in Settings, on the iPhone and the Mac (#924): the API
/// call comes first, then the user is refreshed so the Gmail section goes
/// away. A failed call leaves the section, for the inline failure line.
@Suite("Disconnect Gmail")
@MainActor
struct GmailDisconnectTests {
    struct Failure: Error {}

    final class Steps {
        var log: [String] = []
    }

    private func run(_ steps: Steps, failing: Bool = false) async throws {
        try await GmailDisconnect.run(
            disconnect: {
                steps.log.append("disconnect")
                if failing { throw Failure() }
            },
            refreshUser: { steps.log.append("refresh") }
        )
    }

    @Test("Calls the API, then refreshes the user")
    func callsTheAPIThenRefreshes() async throws {
        let steps = Steps()
        try await run(steps)
        #expect(steps.log == ["disconnect", "refresh"])
    }

    @Test("A failed call doesn't refresh")
    func failedCallStops() async {
        let steps = Steps()
        await #expect(throws: Failure.self) { try await run(steps, failing: true) }
        #expect(steps.log == ["disconnect"])
    }

    private func connectedService() async -> (UserPreferencesService, MockAPIService) {
        let api = MockAPIService()
        api.getMeResponse = APIUser(
            id: "mock-user-id",
            email: "test@example.com",
            theme: "system",
            gmailAccounts: ["sam@gmail.com"],
            createdAt: Date(timeIntervalSince1970: 1735689600),
            updatedAt: Date(timeIntervalSince1970: 1735689600)
        )
        let service = UserPreferencesService(apiService: api)
        await service.fetchPreferences()
        return (service, api)
    }

    @Test("GET /users/me's addresses show the section")
    func loadsTheAddresses() async {
        let (service, _) = await connectedService()
        #expect(service.gmailAccounts == ["sam@gmail.com"])
    }

    @Test("Disconnecting empties the addresses, so the section goes")
    func disconnectingHidesTheSection() async throws {
        let (service, api) = await connectedService()
        try await service.disconnectGmail()
        #expect(api.disconnectGmailCallCount == 1)
        #expect(service.gmailAccounts.isEmpty)
    }

    @Test("A failure keeps the section, and the error reaches Settings")
    func failureKeepsTheSection() async {
        let (service, api) = await connectedService()
        api.disconnectGmailError = Failure()
        await #expect(throws: Failure.self) { try await service.disconnectGmail() }
        #expect(service.gmailAccounts == ["sam@gmail.com"])
    }

    @Test("The same words as the web")
    func copy() {
        #expect(GmailCopy.connectedAs(["a@gmail.com", "b@gmail.com"]) == "Connected as a@gmail.com, b@gmail.com")
        #expect(GmailCopy.hint == "The Nylon panel in Gmail will ask you to connect again. To remove the panel, uninstall the add-on in Gmail.")
        #expect(GmailCopy.confirmTitle == "Disconnect Gmail?")
        #expect(GmailCopy.failure == "Couldn’t disconnect Gmail")
    }
}
