//
//  LinkMenuUITests.swift
//  Nylon ImpossibleUITests
//
//  The detail's link menu (#1070): named for the link's domain, with the
//  web's items in the web's order, no Retry on a link that fetched, and a
//  "Copied" toast from Copy URL. The fix-shots video records it, so the
//  menu is found by the label main's build shares ("Link options…") and
//  the checks come after the gestures.
//

import XCTest

final class LinkMenuUITests: NylonUITestCase {
    func testLinkMenuMatchesTheWeb() throws {
        launch("detail")
        // The detail route opens "Plan Lisbon trip", whose link fetched.
        let more = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Link options'")).firstMatch
        waitFor(more, timeout: 15)

        print("FIX-SHOTS-GESTURE")
        fflush(stdout)
        sleep(3)

        more.tap()
        let copy = app.buttons["Copy URL"].firstMatch
        waitFor(copy)
        // Held open for the recording.
        sleep(3)

        XCTAssertEqual(more.label, "Link options for visitlisboa.com")
        let items = ["Copy URL", "Show as URL", "Remove"].map { app.buttons[$0].firstMatch }
        for item in items { XCTAssertTrue(item.exists, "\(item) missing") }
        XCTAssertFalse(app.buttons["Retry"].exists, "Retry on a link that fetched")
        let tops = items.map(\.frame.minY)
        XCTAssertEqual(tops, tops.sorted(), "The menu's items are out of order")

        copy.tap()
        waitFor(app.staticTexts["Copied"].firstMatch)
        sleep(2)
    }
}
