//
//  SettingsSheetUITests.swift
//  Nylon ImpossibleUITests
//
//  Settings opens in its own full-height sheet once the account sheet has
//  gone, as Send feedback does. It used to push inside the account sheet,
//  and the pushed view's navigation bar sat about 15pt higher during the
//  push than after it, so the whole page dropped once the slide ended
//  (#907). Done goes back to the board, not to Account.
//
//  The jump itself isn't asserted here: XCUITest waits for the app to go
//  idle after a tap and before each query, so every frame it reads is the
//  settled one, with or without the jump. The fix-shots video shows that
//  part; this test checks where Settings now lives and where Done goes.
//

import XCTest

final class SettingsSheetUITests: NylonUITestCase {
    private var settingsDone: XCUIElement { app.navigationBars.buttons["Done"].firstMatch }

    func testSettingsOpensInItsOwnSheetAndDoneGoesBackToTheBoard() {
        launch("today", dark: true)
        waitFor(row("Review PR for the sync engine"))
        app.buttons["Account"].tap()
        let settingsRow = app.buttons["Settings"].firstMatch
        waitFor(settingsRow)
        print("FIX-SHOTS-GESTURE")
        fflush(stdout)
        sleep(3)
        settingsRow.tap()

        // Settings, with Done in its bar, and the account sheet gone.
        waitFor(settingsDone)
        XCTAssertTrue(app.buttons["Sign out"].waitForNonExistence(timeout: 3), "the account sheet is still up")
        XCTAssertTrue(app.staticTexts["Synced across your devices"].exists)
        sleep(1)

        // Timezone still pushes inside Settings, and back returns to it.
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@ OR label BEGINSWITH %@", "Automatic", "Set by hand")).firstMatch.tap()
        waitFor(app.searchFields["Search"])
        sleep(1)
        app.navigationBars.buttons.element(boundBy: 0).tap()
        waitFor(settingsDone)
        XCTAssertTrue(app.searchFields["Search"].waitForNonExistence(timeout: 3))

        // Done goes back to the board, not to Account.
        settingsDone.tap()
        XCTAssertTrue(settingsDone.waitForNonExistence(timeout: 3))
        waitFor(row("Review PR for the sync engine"))
        XCTAssertFalse(app.buttons["Sign out"].exists, "Done went back to Account")
        sleep(1)
    }

    func testTheSettingsRouteOpensTheSheetWithDone() {
        launch("settings")
        waitFor(settingsDone, timeout: 10)
        XCTAssertFalse(app.buttons["Sign out"].exists)
        // Appearance says what System means, as the web and the Mac do (#1071).
        XCTAssertTrue(app.staticTexts["System follows your device’s light or dark setting."].exists)
    }
}
