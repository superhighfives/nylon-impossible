//
//  LandingClipsUITests.swift
//  Nylon ImpossibleUITests
//
//  The landing page's iPhone clips (#1081), which the phone layout plays
//  for Add in one motion and The open todo. src/marketing records each
//  test with `simctl io recordVideo` from FIX-SHOTS-GESTURE to its end
//  (ios-clips.ts), in light and then dark (`TEST_RUNNER_NYLON_DARK=1`),
//  and cuts it to LANDING_CLIPS' duration. `-NylonTouches YES` draws a
//  mark at each tap.
//
//  The pauses are the clip's timing: each beat holds long enough to be
//  read, and the scene ends well inside the clip, so its crossfade back
//  to the first frame plays over the finished state. The assertions check
//  that each step happened, so a recording that shows something else
//  fails rather than being published.
//

import XCTest

final class LandingClipsUITests: NylonUITestCase {
    private var environment: [String: String] { ProcessInfo.processInfo.environment }

    /// The route, in the recording's appearance and zone (`TEST_RUNNER_NYLON_TZ`,
    /// the manifest's, as the stills' launches pin it), with touch marks.
    private func launchForClip(_ route: String) {
        launch(
            route,
            dark: environment["NYLON_DARK"] == "1",
            extra: ["-NylonTouches", "YES"],
            environment: environment["NYLON_TZ"].map { ["TZ": $0] } ?? [:]
        )
    }

    /// Where recording starts. The recorder takes a moment to begin, and
    /// the clip opens on a second of the screen at rest.
    private func startClip() {
        print("FIX-SHOTS-GESTURE")
        fflush(stdout)
        sleep(1)
    }

    /// A point on screen. Finding an element takes seconds on the capture
    /// Mac, which would leave the clip standing still between taps, so each
    /// test finds its targets in a rehearsal and taps these while recording.
    private func point(_ at: CGPoint) -> XCUICoordinate {
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: at.x, dy: at.y))
    }

    private func centre(_ element: XCUIElement) -> CGPoint {
        CGPoint(x: element.frame.midX, y: element.frame.midY)
    }

    private var composerField: XCUIElement {
        app.textViews["New todo"].exists ? app.textViews["New todo"] : app.textFields["New todo"]
    }

    /// Add in one motion: This week's composer, "Call the dentist friday"
    /// typed and sent, and "Call the dentist" in the list, due Friday.
    func testAddingATodo() throws {
        // Rehearse, for where the field and the send button are.
        launchForClip("week")
        waitFor(row("Plan Lisbon trip"))
        let field = composerField
        waitFor(field)
        let fieldAt = centre(field)
        field.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 15), "The keyboard never came up")
        app.typeText(newTodo)
        let send = app.buttons["Add todo"].firstMatch
        waitFor(send)
        let sendAt = centre(send)
        app.terminate()

        launchForClip("week")
        waitFor(row("Plan Lisbon trip"))
        startClip()
        point(fieldAt).tap()
        sleep(1)
        app.typeText(newTodo)
        usleep(600_000)
        point(sendAt).tap()
        // The hold the crossfade plays over, with room to spare.
        sleep(5)

        // After the clip's end, which the encode cuts at.
        waitFor(row("Call the dentist"))
        XCTAssertFalse(app.buttons[newTodo].exists, "The date stayed in the title")
    }

    private let newTodo = "Call the dentist friday"

    /// The open todo: Plan Lisbon trip's sheet, a subtask ticked, and the
    /// sheet closed again.
    func testOpeningATodo() throws {
        // Rehearse, for where the row, the subtask and the sheet's top are.
        launchForClip("week")
        let lisbon = row("Plan Lisbon trip")
        waitFor(lisbon)
        let lisbonAt = centre(lisbon)
        lisbon.tap()
        let subtask = app.buttons[subtaskTitle].firstMatch
        waitFor(subtask)
        // The checkbox, at the row's leading edge: the row itself doesn't tick.
        let tickAt = CGPoint(x: subtask.frame.minX + 12, y: subtask.frame.midY)
        // The sheet's title is the tallest text with that label: the row's is smaller.
        let title = app.staticTexts.matching(NSPredicate(format: "label == %@", "Plan Lisbon trip"))
            .allElementsBoundByIndex
            .max { $0.frame.height < $1.frame.height } ?? app.staticTexts["Plan Lisbon trip"].firstMatch
        // The grabber, above the title.
        let grabberAt = CGPoint(x: app.frame.midX, y: title.frame.minY - 24)
        app.terminate()

        launchForClip("week")
        waitFor(row("Plan Lisbon trip"))
        startClip()
        point(lisbonAt).tap()
        // Time to take in the notes, subtasks and link.
        sleep(2)
        point(tickAt).tap()
        sleep(1)
        // Down by the grabber, the way a finger closes a sheet.
        point(grabberAt).press(
            forDuration: 0.05,
            thenDragTo: point(CGPoint(x: grabberAt.x, y: app.frame.maxY - 40)),
            withVelocity: 2500,
            thenHoldForDuration: 0
        )
        // The hold the crossfade plays over, with room to spare.
        sleep(5)

        // After the clip's end, which the encode cuts at.
        XCTAssertTrue(app.buttons[subtaskTitle].waitForNonExistence(timeout: 5), "The sheet didn't close")
        row("Plan Lisbon trip").tap()
        let ticked = app.buttons[subtaskTitle].firstMatch
        waitFor(ticked)
        XCTAssertEqual(ticked.value as? String, "Done", "The subtask wasn't ticked")
    }

    private let subtaskTitle = "Find an apartment in Alfama"
}
