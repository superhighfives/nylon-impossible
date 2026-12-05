//
//  UserPreferencesService.swift
//  Nylon Impossible
//

import Foundation

@MainActor
@Observable
final class UserPreferencesService {
    private let apiService: any APIProviding

    /// Appearance preference: "light" | "dark" | "system". Synced across devices.
    var theme: String = "system"
    /// IANA zone the server's aging sweep uses for "local midnight".
    var timezone: String = "UTC"
    /// When true the app keeps `timezone` in step with the device. Picking a
    /// zone by hand in Settings turns it off.
    var timezoneAuto: Bool = true
    /// What the last overnight sweep moved, for Today's note. Only
    /// `GET /users/me` carries it, so only a fetch changes it.
    var lastSweep: LastSweep?
    /// Whether the account has the admin role, which shows the feedback
    /// button. Only `GET /users/me` carries it.
    var isAdmin = false
    /// Google addresses connected through the Gmail add-on. Settings shows
    /// its Gmail section, with Disconnect Gmail, while there's one.
    var gmailAccounts: [String] = []
    var isLoading: Bool = false
    var error: Error?

    /// Set once the account's preferences have loaded, so a device-zone report
    /// never runs against defaults and overwrites a manual choice.
    private var hasLoaded = false

    /// Where the zone and last sweep are kept between launches, or nil to keep
    /// them in memory only. Without them Today's overnight line can't be drawn
    /// until `GET /users/me` answers, so it fades in above the list and pushes
    /// the rows down a beat after launch.
    private let cache: UserDefaults?
    static let cachedSweepKey = "preferences.lastSweep"
    static let cachedTimezoneKey = "preferences.timezone"

    init(apiService: any APIProviding, cache: UserDefaults? = nil) {
        self.apiService = apiService
        self.cache = cache
        if let cache {
            timezone = cache.string(forKey: Self.cachedTimezoneKey) ?? timezone
            lastSweep = cache.data(forKey: Self.cachedSweepKey)
                .flatMap { try? JSONDecoder().decode(LastSweep.self, from: $0) }
        }
    }

    private func persist() {
        guard let cache else { return }
        cache.set(timezone, forKey: Self.cachedTimezoneKey)
        if let lastSweep, let data = try? JSONEncoder().encode(lastSweep) {
            cache.set(data, forKey: Self.cachedSweepKey)
        } else {
            cache.removeObject(forKey: Self.cachedSweepKey)
        }
    }

    /// The device's current zone. `autoupdatingCurrent` follows a change made
    /// while the app is running, which `TimeZone.current` may not.
    nonisolated static var deviceTimeZone: String { TimeZone.autoupdatingCurrent.identifier }

    /// Clears locally-held preference state on sign out so a subsequent sign-in
    /// with a different account doesn't inherit the previous account's theme.
    /// `fetchPreferences()` re-populates it for the new account.
    func resetLocalState() {
        theme = "system"
        timezone = "UTC"
        timezoneAuto = true
        lastSweep = nil
        isAdmin = false
        gmailAccounts = []
        hasLoaded = false
        persist()
    }

    func fetchPreferences() async {
        isLoading = true
        error = nil

        do {
            let user = try await apiService.getMe()
            apply(user)
            lastSweep = user.lastSweep
            isAdmin = user.isAdmin ?? false
            gmailAccounts = user.gmailAccounts ?? []
            hasLoaded = true
            persist()
        } catch {
            self.error = error
            print("Failed to fetch user preferences: \(error)")
        }

        isLoading = false

        // Launch is one of the moments the device zone is reported.
        await reportDeviceTimezone()
    }

    /// Pick up a sweep that ran while the app was in the background. Called on
    /// return to the foreground; launch is covered by `fetchPreferences()`.
    /// Silent on failure — the note just doesn't appear.
    func refreshLastSweep() async {
        guard hasLoaded else { return }
        do {
            lastSweep = try await apiService.getMe().lastSweep
            persist()
        } catch {
            print("Failed to refresh the overnight sweep: \(error)")
        }
    }

    func setTheme(_ newTheme: String) async {
        let previousTheme = theme
        theme = newTheme
        error = nil

        do {
            let user = try await apiService.updateMe(UpdateUserRequest(theme: newTheme))
            theme = user.theme ?? "system"
        } catch {
            theme = previousTheme
            self.error = error
            print("Failed to update theme: \(error)")
        }
    }

    // MARK: - Timezone

    /// The zone to report, or nil when there's nothing to do: automatic is
    /// off, the zones already match, or the device zone isn't a real one.
    /// Mirrors `automaticTimezoneUpdate` in `@nylon-impossible/shared`.
    nonisolated static func automaticTimezoneUpdate(
        stored: String,
        isAutomatic: Bool,
        device: String
    ) -> String? {
        guard isAutomatic,
              !device.isEmpty,
              TimeZone(identifier: device) != nil,
              device != stored else { return nil }
        return device
    }

    /// Report the device zone if the account follows it and it changed. Called
    /// on launch, on `NSSystemTimeZoneDidChange`, and on return to the
    /// foreground. Silent on failure; the next trigger tries again.
    func reportDeviceTimezone(_ device: String = UserPreferencesService.deviceTimeZone) async {
        guard hasLoaded,
              let next = Self.automaticTimezoneUpdate(
                stored: timezone,
                isAutomatic: timezoneAuto,
                device: device
              ) else { return }

        do {
            apply(try await apiService.updateMe(UpdateUserRequest(timezone: next)))
        } catch {
            print("Failed to report device timezone: \(error)")
        }
    }

    /// Pick a zone by hand. Turns automatic off so travelling doesn't undo it.
    func setManualTimezone(_ zone: String) async {
        await updateTimezone(zone: zone, isAutomatic: false)
    }

    /// Hand the zone back to the device.
    func setAutomaticTimezone(device: String = UserPreferencesService.deviceTimeZone) async {
        await updateTimezone(zone: device, isAutomatic: true)
    }

    private func updateTimezone(zone: String, isAutomatic: Bool) async {
        let previous = (timezone, timezoneAuto)
        timezone = zone
        timezoneAuto = isAutomatic
        error = nil

        do {
            apply(try await apiService.updateMe(
                UpdateUserRequest(timezone: zone, timezoneAuto: isAutomatic)
            ))
        } catch {
            (timezone, timezoneAuto) = previous
            self.error = error
            print("Failed to update timezone: \(error)")
        }
    }

    private func apply(_ user: APIUser) {
        theme = user.theme ?? "system"
        timezone = user.timezone ?? "UTC"
        timezoneAuto = user.timezoneAuto ?? true
        if let accounts = user.gmailAccounts { gmailAccounts = accounts }
        persist()
    }

    // MARK: - Gmail

    /// Disconnect Gmail, then refresh the user so the section goes away.
    /// Throws if the request fails, leaving the section as it was; Settings
    /// shows its failure line.
    func disconnectGmail() async throws {
        try await GmailDisconnect.run(
            disconnect: { try await apiService.disconnectGmail() },
            refreshUser: { await refreshGmailAccounts(disconnected: true) }
        )
    }

    /// Hides the section straight away, then asks the server what's still
    /// connected. A failed refresh keeps it hidden: the disconnect went through.
    private func refreshGmailAccounts(disconnected: Bool) async {
        if disconnected { gmailAccounts = [] }
        do {
            if let accounts = try await apiService.getMe().gmailAccounts {
                gmailAccounts = accounts
            }
        } catch {
            print("Failed to refresh Gmail accounts: \(error)")
        }
    }
}

/// The steps after "Disconnect" is confirmed in Settings, on the iPhone and
/// the Mac, in order: ask the API to remove every link, then refresh the user
/// so the Gmail section goes away. A failed request stops before the refresh.
@MainActor
enum GmailDisconnect {
    static func run(
        disconnect: () async throws -> Void,
        refreshUser: () async -> Void
    ) async throws {
        try await disconnect()
        await refreshUser()
    }
}

/// Settings' Gmail section, the same words on the iPhone, the Mac and the web
/// (principle 5). The Mac's button adds an ellipsis, because it asks first.
enum GmailCopy {
    static let section = "Gmail"
    static let button = "Disconnect Gmail"
    static let hint = "The Nylon panel in Gmail will ask you to connect again. To remove the panel, uninstall the add-on in Gmail."
    static let confirmTitle = "Disconnect Gmail?"
    static let confirmMessage = "The Nylon panel in Gmail will ask you to connect again."
    static let confirmAction = "Disconnect"
    static let failure = "Couldn’t disconnect Gmail"

    /// "Connected as name@gmail.com", several joined with ", ".
    static func connectedAs(_ accounts: [String]) -> String {
        "Connected as \(accounts.joined(separator: ", "))"
    }
}
