//
//  MacSettingsView.swift
//  Nylon Impossible
//
//  The Settings window, opened from the popover's footer. The same contents
//  as iOS Settings — appearance, timezone (automatic, or picked by hand),
//  your account, Gmail (while it's connected), signing out and deleting the
//  account — plus the Mac's own:
//  open at login and the quick-add hotkey. A native grouped form, because
//  that's what a Mac Settings window is; the words and the order follow the
//  app.
//

#if os(macOS)
import AppKit
import ClerkKit
import ServiceManagement
import SwiftData
import SwiftUI

struct MacSettingsView: View {
    enum Tab: Hashable { case general, account }

    @State private var tab: Tab

    /// The `account` screen route opens on the Account tab.
    init(tab: Tab = .general) {
        _tab = State(initialValue: tab)
    }

    var body: some View {
        TabView(selection: $tab) {
            MacGeneralSettings()
                .tabItem { Label("General", systemImage: Theme.Icon.settings) }
                .tag(Tab.general)
            MacAccountSettings()
                .tabItem { Label("Account", systemImage: "person.crop.circle") }
                .tag(Tab.account)
        }
        .frame(width: 520)
        .fixedSize(horizontal: false, vertical: true)
    }
}

// MARK: - General

struct MacGeneralSettings: View {
    @Environment(UserPreferencesService.self) private var preferences
    @Environment(MacSettings.self) private var settings
    @Environment(MacLoginItem.self) private var loginItem
    @Environment(\.screenRoute) private var screenRoute
    @State private var isRecording = false
    /// A theme or zone change that didn't save, shown in red under its
    /// control as open at login's failure is: this window has no toast.
    /// Each is cleared by the next try at its own control.
    @State private var themeFailed = false
    @State private var timezoneFailed = false

    var body: some View {
        Form {
            Section {
                Picker("Appearance", selection: Binding(
                    get: { preferences.theme },
                    set: { value in
                        themeFailed = false
                        Task { themeFailed = !(await preferences.setTheme(value)) }
                    }
                )) {
                    Text("System").tag("system")
                    Text("Light").tag("light")
                    Text("Dark").tag("dark")
                }
                .pickerStyle(.segmented)
                if themeFailed {
                    Text(ToastCopy.themeFailed)
                        .foregroundStyle(Theme.Colors.overdue)
                }
            } footer: {
                Text("Synced across your devices")
                    .foregroundStyle(.secondary)
            }

            Section {
                Toggle("Set timezone automatically", isOn: Binding(
                    get: { preferences.timezoneAuto },
                    set: { automatic in
                        let zone = preferences.timezone
                        changeTimezone {
                            automatic
                                ? await preferences.setAutomaticTimezone()
                                : await preferences.setManualTimezone(zone)
                        }
                    }
                ))
                if preferences.timezoneAuto {
                    LabeledContent("Timezone", value: TimezoneLabel.text(UserPreferencesService.deviceTimeZone))
                } else {
                    Picker("Timezone", selection: Binding(
                        get: { preferences.timezone },
                        set: { zone in changeTimezone { await preferences.setManualTimezone(zone) } }
                    )) {
                        ForEach(Self.zones(including: preferences.timezone), id: \.self) { zone in
                            Text(TimezoneLabel.text(zone)).tag(zone)
                        }
                    }
                }
                if timezoneFailed {
                    Text(ToastCopy.timezoneFailed)
                        .foregroundStyle(Theme.Colors.overdue)
                }
            } footer: {
                Text("Today moves to this week, and this week to someday, at your local midnight. A todo gets at least a full day in today.")
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }

            Section("This Mac") {
                Toggle("Open at login", isOn: Binding(
                    get: { loginItem.isOn },
                    set: { loginItem.setEnabled($0) }
                ))
                switch loginItem.state {
                case .failedToTurnOn:
                    Text("Couldn’t turn on open at login")
                        .foregroundStyle(Theme.Colors.overdue)
                case .failedToTurnOff:
                    Text("Couldn’t turn off open at login")
                        .foregroundStyle(Theme.Colors.overdue)
                case .needsApproval:
                    HStack {
                        Text("Allow Nylon in System Settings → Login Items.")
                        Spacer()
                        Button("Open Login Items") { SMAppService.openSystemSettingsLoginItems() }
                    }
                case .on, .off:
                    EmptyView()
                }
                Toggle("Quick add from anywhere", isOn: Binding(
                    get: { settings.hotKeyEnabled },
                    set: { enabled in
                        settings.hotKeyEnabled = enabled
                        MacServices.shared.applyHotKey()
                    }
                ))
                if settings.hotKeyEnabled {
                    LabeledContent("Shortcut") {
                        HotKeyRecorder(shortcut: settings.hotKey, isRecording: $isRecording) { shortcut in
                            settings.hotKey = shortcut
                            MacServices.shared.applyHotKey()
                        }
                    }
                    if settings.hotKeyStatus == .unavailable {
                        Text("Another app is using \(settings.hotKey.displayString). Pick a different shortcut.")
                            .foregroundStyle(Theme.Colors.overdue)
                    }
                }
            }
        }
        .formStyle(.grouped)
        // Login Items can change in System Settings while this is closed.
        .onAppear {
            loginItem.refresh()
            if screenRoute == .settingserror {
                themeFailed = true
                timezoneFailed = true
            }
        }
    }

    /// A zone pick or a flip of "Set timezone automatically": clears the
    /// timezone line, and shows it again if this try doesn't save either.
    private func changeTimezone(_ change: @escaping () async -> Bool) {
        timezoneFailed = false
        Task { timezoneFailed = !(await change()) }
    }

    /// Every zone the system knows, with the current one first if it isn't
    /// among them (an old identifier synced from another device).
    static func zones(including current: String) -> [String] {
        let known = TimeZone.knownTimeZoneIdentifiers
        return known.contains(current) ? known : [current] + known
    }
}

/// Click, then press the new shortcut. Escape cancels; a combination without
/// ⌃, ⌥ or ⌘ is refused, since it would fire while typing in other apps.
struct HotKeyRecorder: View {
    let shortcut: HotKeyShortcut
    @Binding var isRecording: Bool
    let onChange: (HotKeyShortcut) -> Void

    @State private var monitor: Any?

    var body: some View {
        Button {
            isRecording ? stop() : start()
        } label: {
            Text(isRecording ? "Type a shortcut…" : shortcut.displayString)
                .monospacedDigit()
                .frame(minWidth: 110)
        }
        .onDisappear(perform: stop)
        .accessibilityLabel(isRecording ? "Recording shortcut" : "Quick add shortcut, \(shortcut.displayString)")
    }

    private func start() {
        isRecording = true
        // The hotkey would otherwise fire on the combination being recorded.
        MacServices.shared.hotKey?.unregister()
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
            if event.keyCode == 53 { // Escape
                stop()
                return nil
            }
            let candidate = HotKeyShortcut(keyCode: UInt32(event.keyCode), modifierFlags: event.modifierFlags)
            guard candidate.isValid else {
                NSSound.beep()
                return nil
            }
            onChange(candidate)
            stop()
            return nil
        }
    }

    private func stop() {
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
        if isRecording {
            isRecording = false
            MacServices.shared.applyHotKey()
        }
    }
}

// MARK: - Account

struct MacAccountSettings: View {
    @Environment(AuthService.self) private var authService
    @Environment(UserPreferencesService.self) private var preferences
    @Environment(SyncService.self) private var syncService
    @Environment(\.modelContext) private var modelContext
    @Environment(\.screenRoute) private var screenRoute

    @State private var confirmsDelete = false
    /// Sign-out couldn't send every change: ask before losing them.
    @State private var confirmsSignOut = false
    @State private var isDeleting = false
    @State private var deleteMessage: String?
    @State private var confirmsDisconnect = false
    @State private var isDisconnecting = false
    @State private var disconnectMessage: String?

    private var name: String {
        if screenRoute != nil { return "Charlie Gleason" }
        return authService.userDisplayName ?? authService.userEmail ?? "Not signed in"
    }

    private var isSignedIn: Bool { screenRoute != nil || authService.isSignedIn }

    var body: some View {
        Form {
            Section {
                HStack(spacing: Theme.Space.s3) {
                    AvatarView(
                        imageURL: screenRoute == nil ? authService.userImageURL : nil,
                        initials: screenRoute == nil ? (authService.userInitials ?? "?") : "CG",
                        size: 40
                    )
                    VStack(alignment: .leading, spacing: 2) {
                        Text(name).font(.headline)
                        if let email = screenRoute == nil ? authService.userEmail : "charlie@example.com" {
                            Text(email).foregroundStyle(.secondary)
                        }
                    }
                    Spacer()
                    if isSignedIn {
                        Button("Sign out") {
                            Task {
                                if await syncService.sendPendingChanges() {
                                    await authService.signOut()
                                } else {
                                    confirmsSignOut = true
                                }
                            }
                        }
                    }
                }
                .padding(.vertical, Theme.Space.s1)
            }

            Section {
                Link("Privacy policy", destination: URL(string: "https://nylonimpossible.com/privacy")!)
                Link("Terms of service", destination: URL(string: "https://nylonimpossible.com/terms")!)
                Link("Report a problem", destination: Config.reportProblemURL)
            }

            if isSignedIn && !preferences.gmailAccounts.isEmpty {
                Section {
                    LabeledContent("Connected as") {
                        Text(preferences.gmailAccounts.joined(separator: ", "))
                            .textSelection(.enabled)
                    }
                    HStack {
                        // Ink, not red: it deletes no todos.
                        Button("\(GmailCopy.button)…") { confirmsDisconnect = true }
                            .disabled(isDisconnecting)
                        if isDisconnecting { ProgressView().controlSize(.small) }
                    }
                    if let disconnectMessage {
                        Text(disconnectMessage).foregroundStyle(Theme.Colors.overdue)
                    }
                } header: {
                    Text(GmailCopy.section)
                } footer: {
                    Text(GmailCopy.hint)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }

            if isSignedIn {
                Section {
                    HStack {
                        Button("Delete my account…", role: .destructive) { confirmsDelete = true }
                            .disabled(isDeleting)
                        if isDeleting { ProgressView().controlSize(.small) }
                    }
                    if let deleteMessage {
                        Text(deleteMessage).foregroundStyle(Theme.Colors.overdue)
                    }
                } footer: {
                    Text("Permanently deletes your account, todos and lists. This can’t be undone.")
                        .foregroundStyle(.secondary)
                }
            }
        }
        .formStyle(.grouped)
        .alert("Delete your account?", isPresented: $confirmsDelete) {
            Button("Cancel", role: .cancel) {}
            Button("Delete", role: .destructive) { Task { await performDelete() } }
        } message: {
            Text("This permanently deletes your account, todos and lists. This can’t be undone.")
        }
        .alert(GmailCopy.confirmTitle, isPresented: $confirmsDisconnect) {
            Button("Cancel", role: .cancel) {}
            Button(GmailCopy.confirmAction) { Task { await performDisconnect() } }
        } message: {
            Text(GmailCopy.confirmMessage)
        }
        .alert("Some changes haven’t synced", isPresented: $confirmsSignOut) {
            Button("Cancel", role: .cancel) {}
            Button("Sign out", role: .destructive) { Task { await authService.signOut() } }
        } message: {
            Text("If you sign out now, they’re lost. Stay signed in, and they’ll sync when you’re back online.")
        }
    }

    private func performDisconnect() async {
        isDisconnecting = true
        disconnectMessage = nil
        defer { isDisconnecting = false }
        do {
            try await preferences.disconnectGmail()
        } catch {
            disconnectMessage = GmailCopy.failure
        }
    }

    private func performDelete() async {
        guard let api = syncService.apiService else { return }
        isDeleting = true
        deleteMessage = nil
        defer { isDeleting = false }
        do {
            try await api.deleteMe()
            // The account is already gone on the server, so a failed local
            // wipe isn't worth surfacing or retrying: sign out regardless.
            try? modelContext.delete(model: TodoItem.self)
            try? modelContext.delete(model: TodoUrl.self)
            try? modelContext.delete(model: TodoListModel.self)
            try? modelContext.save()
            syncService.reset()
            await authService.signOut()
        } catch {
            deleteMessage = "Couldn’t delete your account. Try again."
        }
    }
}
#endif
