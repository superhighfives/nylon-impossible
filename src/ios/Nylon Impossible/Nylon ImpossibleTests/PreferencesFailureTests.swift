//
//  PreferencesFailureTests.swift
//  Nylon ImpossibleTests
//
//  A theme or timezone change from Settings that doesn't save puts the old
//  value back and tells the view, which shows "Couldn’t change the theme" or
//  "Couldn’t change the timezone" (#928).
//

import Foundation
import Testing
@testable import Nylon_Impossible

@Suite("Settings changes that don't save")
@MainActor
struct PreferencesFailureTests {
    private func makeService(theme: String = "light", timezone: String = "Europe/London", auto: Bool) async
        -> (UserPreferencesService, MockAPIService) {
        let api = MockAPIService()
        api.getMeResponse = APIUser(
            id: "u", email: "e@x.com", theme: theme,
            timezone: timezone, timezoneAuto: auto,
            createdAt: Date(), updatedAt: Date()
        )
        let service = UserPreferencesService(apiService: api)
        await service.fetchPreferences()
        return (service, api)
    }

    private let offline = APIError.networkError(URLError(.notConnectedToInternet), url: "https://api.example.com/users/me")

    @Test("A failed theme change puts the old theme back and says so")
    func themeFails() async {
        let (service, api) = await makeService(auto: false)
        api.updateMeError = offline
        #expect(await service.setTheme("dark") == false)
        #expect(service.theme == "light")
    }

    @Test("A theme change that saves says so")
    func themeSaves() async {
        let (service, _) = await makeService(auto: false)
        #expect(await service.setTheme("dark"))
        #expect(service.theme == "dark")
    }

    @Test("A failed manual zone pick puts the zone and automatic back")
    func manualFails() async {
        let (service, api) = await makeService(timezone: "Europe/London", auto: true)
        // Loading reports the device's zone, since automatic is on.
        let before = service.timezone
        api.updateMeError = offline
        #expect(await service.setManualTimezone("Asia/Tokyo") == false)
        #expect(service.timezone == before)
        #expect(service.timezoneAuto)
    }

    @Test("A failed switch to automatic puts the manual zone back")
    func automaticOnFails() async {
        let (service, api) = await makeService(timezone: "Asia/Tokyo", auto: false)
        api.updateMeError = offline
        #expect(await service.setAutomaticTimezone(device: "Europe/London") == false)
        #expect(service.timezone == "Asia/Tokyo")
        #expect(service.timezoneAuto == false)
    }

    @Test("A failed switch away from automatic keeps it on")
    func automaticOffFails() async {
        let (service, api) = await makeService(timezone: "Europe/London", auto: true)
        let before = service.timezone
        api.updateMeError = offline
        // What "Set timezone automatically" off sends: the current zone, by hand.
        #expect(await service.setManualTimezone(before) == false)
        #expect(service.timezone == before)
        #expect(service.timezoneAuto)
    }

    @Test("Zone changes that save say so")
    func timezoneSaves() async {
        let (service, _) = await makeService(timezone: "Europe/London", auto: true)
        #expect(await service.setManualTimezone("Asia/Tokyo"))
        #expect(service.timezone == "Asia/Tokyo")
        #expect(service.timezoneAuto == false)
        #expect(await service.setAutomaticTimezone(device: "Europe/London"))
        #expect(service.timezoneAuto)
    }
}
