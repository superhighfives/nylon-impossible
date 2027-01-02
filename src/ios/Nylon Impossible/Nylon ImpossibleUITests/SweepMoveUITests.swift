//
//  SweepMoveUITests.swift
//  Nylon ImpossibleUITests
//
//  What a row says about the sweep when it's drawn. A todo that has just
//  entered Today moves two midnights from now at the soonest, so its row
//  says nothing about moving: "Moves in under 12 hours" starts 12 hours
//  before the move (#1064).
//

import XCTest

final class SweepMoveUITests: NylonUITestCase {
    func testATodoJustAddedToTodaySaysNothingAboutMoving() {
        launch("today")
        // In Today since the route drew it, a moment ago.
        let row = row("Review PR for the sync engine")
        waitFor(row)
        let value = row.value as? String ?? ""
        XCTAssertFalse(value.contains("Moves"), "A todo just added to Today reads \"\(value)\"")
    }

    /// The same in This week, where the first step is "Moves tomorrow"; one
    /// the sweep does move tonight still says so.
    func testThisWeekSaysTonightOnlyForTheTodoMovingTonight() {
        launch("week")
        let fresh = row("Send invoice to Pika")
        waitFor(fresh)
        let freshValue = fresh.value as? String ?? ""
        XCTAssertFalse(freshValue.contains("Moves"), "A todo just added to This week reads \"\(freshValue)\"")
        let tonight = row("Book dentist appointment").value as? String ?? ""
        XCTAssertTrue(tonight.contains("Moves tonight"), "The todo moving tonight reads \"\(tonight)\"")
    }
}
