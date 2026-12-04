//
//  DueMenuUITests.swift
//  Nylon ImpossibleUITests
//
//  The detail's Due menu keeps "Pick a date…" while the calendar is open
//  (#933). It used to read "Hide calendar" then, so the iPhone's Due list
//  differed from every other one. Open, it shows a checkmark in place of the
//  calendar icon, which the recording shows; a query can only see the title.
//

import XCTest

final class DueMenuUITests: NylonUITestCase {
    func testPickADateKeepsItsTitleWithTheCalendarOpen() throws {
        launch("detail", dark: true)
        let due = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Due, '")).firstMatch
        waitFor(due, timeout: 15)

        // Open the calendar from the Due menu.
        due.tap()
        let pick = app.buttons["Pick a date…"].firstMatch
        waitFor(pick)
        pick.tap()
        _ = app.datePickers.firstMatch.waitForExistence(timeout: 5)

        print("FIX-SHOTS-GESTURE")
        fflush(stdout)
        sleep(3)

        // Reopen the menu with the calendar showing: the same title, now
        // with a checkmark. Held open for the recording.
        due.tap()
        waitFor(pick)
        XCTAssertFalse(app.buttons["Hide calendar"].exists)
        sleep(3)

        // Closing it from the same item still works.
        pick.tap()
        sleep(1)
        due.tap()
        waitFor(pick)
        sleep(2)
    }
}
