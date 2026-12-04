//
//  LinkInfoTests.swift
//  Nylon ImpossibleTests
//
//  `isEmailLink(_:)`, which decides whether `LinkCard` shows a link as an
//  email (the subject as its title, "Gmail" under it) or as a web page.
//

import Testing
@testable import Nylon_Impossible

@Suite("isEmailLink(_:)")
struct LinkInfoTests {
    @Test("a Gmail thread is an email link", arguments: [
        "https://mail.google.com/mail/u/0/#inbox/FMfcgzQXJWDsKmvLwRprQjvRGSKMxWrn",
        "https://MAIL.GOOGLE.COM/mail/u/0/",
    ])
    func gmail(url: String) {
        #expect(isEmailLink(url))
    }

    @Test("any other host isn't", arguments: [
        "https://google.com/mail",
        "https://gmail.com",
        "https://example.com/mail.google.com",
        "https://outlook.live.com/mail/0/inbox",
    ])
    func otherHosts(url: String) {
        #expect(!isEmailLink(url))
    }

    @Test("an unparseable string isn't", arguments: ["", "not a url", "mail.google.com"])
    func unparseable(url: String) {
        #expect(!isEmailLink(url))
    }
}
