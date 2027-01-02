//
//  AppCopyTests.swift
//  Nylon ImpossibleTests
//
//  The words shared with the web (shared's `APP_COPY`, tested in
//  api/test/unit/app-copy.test.ts).
//

import Foundation
import Testing
@testable import Nylon_Impossible

@Suite("AppCopy")
struct AppCopyTests {
    @Test("Words the feedback prompt as the web does")
    func feedbackPrompt() {
        #expect(AppCopy.feedbackPrompt == "What’s wrong, or what could be better?")
    }

    @Test("Words the Appearance hint as the web does")
    func appearanceHint() {
        #expect(AppCopy.appearanceHint == "System follows your device’s light or dark setting.")
    }

    @Test("Words the loading line as the web does")
    func loading() {
        #expect(MastheadCopy.loading == "Getting your lists…")
    }
}
