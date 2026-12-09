import CoreGraphics
import Testing
@testable import Nylon_Impossible

/// The composer's grabber follows the finger a little and hides the keyboard
/// past a threshold (#985).
@Suite("Composer grabber pull")
struct ComposerHandlePullTests {
    private typealias Pull = Composer.HandlePull

    @Test("At rest the card doesn't move")
    func restsAtZero() {
        #expect(Pull.offset(0) == 0)
    }

    @Test("The card follows the finger both ways", arguments: [2.0, 6.0, 12.0, 40.0])
    func followsBothWays(_ distance: CGFloat) {
        #expect(Pull.offset(distance) > 0)
        #expect(Pull.offset(-distance) < 0)
        #expect(Pull.offset(-distance) == -Pull.offset(distance))
    }

    @Test("Never more than 10pt either way, however far the finger goes", arguments: [10.0, 50.0, 400.0, 5_000.0])
    func staysWithinReach(_ distance: CGFloat) {
        #expect(Pull.reach == 10)
        #expect(abs(Pull.offset(distance)) <= Pull.reach)
        #expect(abs(Pull.offset(-distance)) <= Pull.reach)
    }

    @Test("Close to the finger at first, then resisting")
    func rubberBands() {
        // A small drag moves nearly as far as the finger.
        #expect(Pull.offset(2) > 1.5)
        // Further out, each extra point moves the card less.
        let near = Pull.offset(6) - Pull.offset(4)
        let far = Pull.offset(26) - Pull.offset(24)
        #expect(far < near)
        // Still moving, so it never feels stuck.
        #expect(Pull.offset(26) > Pull.offset(24))
        // By the threshold the card has visibly moved.
        #expect(Pull.offset(Pull.threshold) > 6)
    }

    @Test("Letting go more than 12pt down hides the keyboard")
    func hidesPastThreshold() {
        #expect(Pull.hidesKeyboard(13))
        #expect(Pull.hidesKeyboard(80))
    }

    @Test("Letting go up, or not far enough down, keeps it", arguments: [-80.0, -13.0, 0.0, 6.0, 12.0])
    func keepsKeyboard(_ distance: CGFloat) {
        #expect(!Pull.hidesKeyboard(distance))
    }
}
