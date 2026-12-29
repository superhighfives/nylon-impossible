//
//  LinkMenuUITests.swift
//  Nylon ImpossibleUITests
//
//  The detail's link menu (#1070): named for the link's domain, with the
//  web's items in the web's order, no Retry on a link that fetched, and a
//  "Copied" toast from Copy URL.
//

import XCTest

final class LinkMenuUITests: NylonUITestCase {
    func testLinkMenuMatchesTheWeb() throws {
        launch("detail")
        // The detail route opens "Plan Lisbon trip", whose link fetched.
        let more = app.buttons["Link options for visitlisboa.com"].firstMatch
        waitFor(more, timeout: 15)
        more.tap()

        let copy = app.buttons["Copy URL"].firstMatch
        waitFor(copy)
        let items = ["Copy URL", "Show as URL", "Remove"].map { app.buttons[$0].firstMatch }
        for item in items { XCTAssertTrue(item.exists, "\(item) missing") }
        XCTAssertFalse(app.buttons["Retry"].exists, "Retry on a link that fetched")
        let tops = items.map(\.frame.minY)
        XCTAssertEqual(tops, tops.sorted(), "The menu's items are out of order")
        // Held open for the Try it shot.
        sleep(2)

        copy.tap()
        waitFor(app.staticTexts["Copied"].firstMatch)
    }
}
