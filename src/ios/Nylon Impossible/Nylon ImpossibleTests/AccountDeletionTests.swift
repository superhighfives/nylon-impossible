import Testing
@testable import Nylon_Impossible

/// Deleting your account on iPhone goes back to sign-in in one movement: the
/// Settings sheet closes, then the session ends. It used to pop Settings
/// after signing out, which slid back to the account page and dropped the
/// sheet to half height on the way (#884).
@Suite("Account deletion")
@MainActor
struct AccountDeletionTests {
    struct Failure: Error {}

    final class Steps {
        var log: [String] = []
    }

    private func run(_ steps: Steps, failing: Bool = false) async throws {
        try await AccountDeletion.run(
            deleteAccount: {
                steps.log.append("delete")
                if failing { throw Failure() }
            },
            clearLocalData: { steps.log.append("clear") },
            closeSheet: { steps.log.append("close") },
            signOut: { steps.log.append("signOut") }
        )
    }

    @Test("Closes the whole sheet before signing out")
    func closesTheSheetBeforeSigningOut() async throws {
        let steps = Steps()
        try await run(steps)
        #expect(steps.log == ["delete", "clear", "close", "signOut"])
    }

    @Test("A failed delete keeps the sheet open and the session")
    func failedDeleteChangesNothing() async {
        let steps = Steps()
        await #expect(throws: Failure.self) { try await run(steps, failing: true) }
        #expect(steps.log == ["delete"])
    }
}
