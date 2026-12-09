//
//  ComposerHandleUITests.swift
//  Nylon ImpossibleUITests
//
//  The composer's grabber gave no feedback while held (#985). Now the card
//  follows the finger a little either way, and letting go below it hides
//  the keyboard. The card's movement can't be queried while the finger is
//  down, so the fix-shots recording is the evidence for that; the
//  assertions cover what a release does.
//

import XCTest

final class ComposerHandleUITests: NylonUITestCase {
    func testPullingTheGrabberUpThenDown() throws {
        launch("today", dark: true)
        waitFor(row("Call Mum about Sunday lunch"))

        // As in the report: Today, the composer focused, the keyboard up.
        let field = app.textViews["New todo"].exists ? app.textViews["New todo"] : app.textFields["New todo"]
        waitFor(field)
        field.tap()
        let grabber = app.buttons["Hide keyboard"].firstMatch
        waitFor(grabber)
        // Only for the picture: a fresh simulator can be slow with it.
        _ = app.keyboards.firstMatch.waitForExistence(timeout: 15)

        print("FIX-SHOTS-GESTURE")
        fflush(stdout)
        sleep(3)

        let start = grabber.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))

        // Up, held so the card can be seen following, then let go: the
        // keyboard stays and the card settles back.
        start.press(
            forDuration: 0.2,
            thenDragTo: start.withOffset(CGVector(dx: 0, dy: -60)),
            withVelocity: .slow,
            thenHoldForDuration: 1.2
        )
        sleep(1)
        XCTAssertTrue(grabber.exists, "Pulling the grabber up hid the keyboard")

        // Down past the threshold, held, then let go: the keyboard hides.
        let again = grabber.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        again.press(
            forDuration: 0.2,
            thenDragTo: again.withOffset(CGVector(dx: 0, dy: 60)),
            withVelocity: .slow,
            thenHoldForDuration: 1.2
        )
        let gone = NSPredicate(format: "exists == false")
        let hidden = expectation(for: gone, evaluatedWith: grabber)
        wait(for: [hidden], timeout: 5)
        sleep(1)
    }
}
