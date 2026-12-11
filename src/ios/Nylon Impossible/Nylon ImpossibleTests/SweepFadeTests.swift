import Testing
import Foundation
import SwiftUI
#if os(iOS)
import UIKit
#endif
@testable import Nylon_Impossible

/// Runs `SweepFade.amount` against src/shared/src/sweep-fade-fixtures.json,
/// the same file the web's sweep-fade test loads, so This week fades a todo
/// alike on both. Then the title's colour, and the server's entry time.
@Suite("SweepFade")
struct SweepFadeTests {
    struct Fixture: Decodable, CustomTestStringConvertible {
        let name: String
        let hours: Double
        let fade: Double

        var testDescription: String { name }
    }

    private struct FixtureFile: Decodable {
        let cases: [Fixture]
    }

    private final class BundleToken {}

    static let fixtures: [Fixture] = {
        guard let url = Bundle(for: BundleToken.self)
            .url(forResource: "sweep-fade-fixtures", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let file = try? JSONDecoder().decode(FixtureFile.self, from: data) else {
            return []
        }
        return file.cases
    }()

    @Test("Loads the shared fixtures")
    func loadsFixtures() {
        #expect(Self.fixtures.count >= 9)
    }

    @Test("Matches the shared fixtures", arguments: fixtures)
    func matchesFixture(_ fixture: Fixture) {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let entered = now.addingTimeInterval(-fixture.hours * 3600)
        #expect(abs(SweepFade.amount(listEnteredAt: entered, now: now) - fixture.fade) < 1e-9)
    }

    @Test("A todo with no entry time doesn't fade")
    func noEntryTime() {
        #expect(SweepFade.amount(listEnteredAt: nil, now: Date()) == 0)
    }

    #if os(iOS)
    private func hex(_ color: UIColor, contrast: UIAccessibilityContrast = .normal, dark: Bool = false) -> UInt32 {
        let traits = UITraitCollection { traits in
            traits.userInterfaceStyle = dark ? .dark : .light
            traits.accessibilityContrast = contrast
        }
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 0
        color.resolvedColor(with: traits).getRed(&red, green: &green, blue: &blue, alpha: &alpha)
        let byte = { (v: CGFloat) in UInt32((v * 255).rounded()) }
        return byte(red) << 16 | byte(green) << 8 | byte(blue)
    }

    @Test("The title goes from ink to inkMuted, halfway at 0.5")
    func titleColor() {
        #expect(hex(UIColor(SweepFade.titleColor(0))) == 0x202020)
        #expect(hex(SweepFade.titleUIColor(0.5)) == 0x424242)
        #expect(hex(UIColor(SweepFade.titleColor(1))) == 0x646464)
        #expect(hex(SweepFade.titleUIColor(1)) == 0x646464)
        #expect(hex(SweepFade.titleUIColor(1), dark: true) == 0xB4B4B4)
    }

    @Test("Under Increase Contrast it ends at inkMuted's highContrast value")
    func increaseContrast() {
        #expect(hex(UIColor(SweepFade.titleColor(1)), contrast: .high) == 0x3F3F3F)
        #expect(hex(SweepFade.titleUIColor(1), contrast: .high) == 0x3F3F3F)
        #expect(hex(SweepFade.titleUIColor(1), contrast: .high, dark: true) == 0xD4D4D4)
        #expect(hex(UIColor(SweepFade.titleColor(0)), contrast: .high) == 0x000000)
    }

    #endif

    @Test("A synced todo takes the server's entry time")
    func takesServerEntryTime() {
        let entered = Date(timeIntervalSince1970: 1_700_000_000)
        let remote = APITodo(
            id: UUID().uuidString, userId: "u", listId: "week", listEnteredAt: entered,
            title: "Renew passport", completed: false,
            createdAt: entered, updatedAt: entered
        )
        let fresh = TodoItem(remote: remote, id: UUID(), userId: "u")
        #expect(fresh.listEnteredAt == entered)

        let local = TodoItem(title: "Renew passport", userId: "u")
        local.listKey = "week"
        local.listEnteredAt = Date()
        #expect(!local.matches(remote: remote))
        local.apply(remote: remote)
        #expect(local.listEnteredAt == entered)
        #expect(local.matches(remote: remote))
    }
}
