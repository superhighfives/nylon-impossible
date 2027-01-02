//
//  LinkCardMenuTests.swift
//  Nylon ImpossibleTests
//
//  A link's ⋯ menu: the web's items, order and words (principle 5, #1070).
//  Retry only when the fetch failed; Copy URL says "Copied". The web's side
//  is DetailSheet.test.tsx, "a link's menu".
//

import Foundation
import Testing
@testable import Nylon_Impossible

@Suite("LinkCard menu")
@MainActor
struct LinkCardMenuTests {
    private let now = Date(timeIntervalSince1970: 1_700_000_000)

    private func link(_ status: FetchStatus, updatedSecondsAgo: TimeInterval = 0) -> APITodoUrl {
        let updated = now.addingTimeInterval(-updatedSecondsAgo)
        return APITodoUrl(
            id: "url-1", todoId: "todo-1", url: "https://www.visitlisboa.com/tram-28",
            title: "Tram 28 — the complete guide", description: nil, siteName: nil,
            favicon: nil, image: nil, showPreview: true,
            position: "a0", fetchStatus: status, fetchedAt: nil,
            createdAt: updated, updatedAt: updated
        )
    }

    @Test("A link that fetched offers Copy URL, Show as URL and Remove, with no Retry")
    func fetched() {
        #expect(LinkCard.menuItems(for: link(.fetched), now: now) == [.copyURL, .togglePreview, .remove])
    }

    @Test("A link whose fetch failed adds Retry before Remove")
    func failed() {
        #expect(LinkCard.menuItems(for: link(.failed), now: now) == [.copyURL, .togglePreview, .retry, .remove])
    }

    @Test("A fetch still pending has nothing to retry until it's been lost")
    func pending() {
        #expect(LinkCard.menuItems(for: link(.pending), now: now) == [.copyURL, .togglePreview, .remove])
        let lost = link(.pending, updatedSecondsAgo: LinkCard.stalePending + 1)
        #expect(LinkCard.menuItems(for: lost, now: now) == [.copyURL, .togglePreview, .retry, .remove])
    }

    @Test("The menu is named for the link's domain, as on the web")
    func label() {
        #expect(LinkCard.menuLabel(for: link(.fetched)) == "Link options for visitlisboa.com")
    }

    @Test("Copy URL copies the full address and toasts Copied")
    func copy() {
        let toasts = ToastCenter()
        var copied: String?
        LinkCard.copy("https://www.visitlisboa.com/tram-28", toasts: toasts) { copied = $0 }
        #expect(copied == "https://www.visitlisboa.com/tram-28")
        #expect(toasts.current?.text == "Copied")
        #expect(toasts.current?.isError == false)
        #expect(toasts.current?.actionLabel == nil)
    }
}
