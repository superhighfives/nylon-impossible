//
//  Nylon_ImpossibleApp.swift
//  Nylon Impossible
//
//  Created by Charlie Gleason on 1/16/26.
//

import SwiftUI
import SwiftData
import ClerkKit
import AppIntents
#if os(iOS)
import BackgroundTasks
#endif
import Sentry
#if os(macOS)
import Security
#endif

@main
struct Nylon_ImpossibleApp: App {
    #if os(iOS)
    // Only here to receive Home Screen quick actions — SwiftUI's App has no
    // hook for them. See AppDelegate.swift.
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    #else
    // The menu bar icon, the global hotkey and `nylon://` links. See
    // Mac/MacAppDelegate.swift.
    @NSApplicationDelegateAdaptor(MacAppDelegate.self) private var appDelegate
    #endif
    @State private var authService = AuthService()
    @State private var syncService: SyncService?
    @State private var preferencesService: UserPreferencesService?
    @State private var feedbackService: FeedbackService?
    
    init() {
        SharedClerk.configure(options: Self.clerkOptions)
        Self.initSentry()
        Self.reportMissingAccessGroup()
        #if os(iOS)
        registerBackgroundTasks()
        #endif
        #if DEBUG
        if let link = ScreenRoute.launchDeepLink { QuickActionService.shared.post(link) }
        #endif
    }

    /// Which build is running. Tests build Debug, so the keychain choice takes
    /// it as an argument to check the Release branch too.
    enum BuildKind {
        case debug, release

        static var current: BuildKind {
            #if DEBUG
            .debug
            #else
            .release
            #endif
        }
    }

    /// Where ClerkKit keeps the session.
    ///
    /// Release builds, on iOS and the Mac, use the keychain access group the
    /// widget and Share extension share (`SharedClerk.keychainConfig`). On
    /// iOS that lets the widget's checkbox mint its own token. On the Mac
    /// it's what puts ClerkKit's items in the data protection keychain:
    /// ClerkKit only uses it on macOS when it's given an access group, and
    /// from 1.7.3 its app-local store (the cached client it rewrites on every
    /// token refresh) goes there too. Without a group every write lands in
    /// the legacy file keychain and waits on its file lock on the main
    /// thread, which hung the menu bar for 2s+ (#942). ClerkKit copies items
    /// across from the file keychain the first time it reads them, so a
    /// session saved before the switch is still found.
    ///
    /// Debug builds on the Mac keep their own service and no access group, so
    /// they stay in the file keychain and never touch the Release build's
    /// items. The file keychain ties each item to the code signature of the
    /// build that wrote it, so a Debug build writing under the release
    /// service would leave items the TestFlight build can't read without a
    /// password prompt. An unsigned (ad-hoc) Debug build has a new signature
    /// every time, so reading a development-signed build's items prompts
    /// every launch: those builds, and screenshot routes (`-NylonScreen`,
    /// which run without an account), get a fresh service for each launch,
    /// with nothing in it to prompt for. They can't stay signed in across
    /// launches, and don't need to.
    static var clerkOptions: Clerk.Options {
        Clerk.Options(keychainConfig: clerkKeychainConfig(for: .current))
    }

    /// The keychain config for a Debug or Release build (see `clerkOptions`).
    ///
    /// `accessGroup` is `SharedClerk.accessGroup` outside tests, which can't
    /// rely on the probe finding a group in an unsigned test host.
    static func clerkKeychainConfig(
        for build: BuildKind,
        accessGroup: @autoclosure () -> String? = SharedClerk.accessGroup
    ) -> Clerk.Options.KeychainConfig {
        #if os(macOS)
        if build == .debug {
            return .init(service: clerkLaunchKeychainService)
        }
        #endif
        return .init(service: SharedClerk.service, accessGroup: accessGroup())
    }

    static let clerkDebugKeychainService = "com.superhighfives.Nylon-Impossible.debug"

    #if os(macOS)
    /// Worked out once per launch, so a second read of `clerkOptions` gets the
    /// same service rather than a fresh, empty one.
    private static let clerkLaunchKeychainService = clerkDebugKeychainService(
        isolated: ScreenRoute.launch != nil || !isSignedByTeam
    )

    /// The Debug build's service: the shared Debug one, or one of its own for
    /// a launch that shouldn't read it.
    static func clerkDebugKeychainService(isolated: Bool) -> String {
        isolated ? "\(clerkDebugKeychainService).\(UUID().uuidString)" : clerkDebugKeychainService
    }

    /// Whether this build carries a team's signature (Xcode's development
    /// signing) rather than an ad-hoc one (`CODE_SIGNING_ALLOWED=NO`, as CI and
    /// command-line builds use). The App Group container can't tell them apart:
    /// an unsigned, unsandboxed build still gets one.
    static var isSignedByTeam: Bool {
        var code: SecCode?
        var staticCode: SecStaticCode?
        var info: CFDictionary?
        guard SecCodeCopySelf([], &code) == errSecSuccess, let code,
              SecCodeCopyStaticCode(code, [], &staticCode) == errSecSuccess, let staticCode,
              SecCodeCopySigningInformation(staticCode, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess,
              let info = info as? [String: Any]
        else { return false }
        return info[kSecCodeInfoTeamIdentifier as String] as? String == AppGroup.teamIdentifier
    }
    #endif

    private static func initSentry() {
        guard let dsn = Config.sentryDSN else { return }

        SentrySDK.start { options in
            options.dsn = dsn
            options.environment = Config.sentryEnvironment
            options.tracesSampleRate = 0.1
            options.enableAutoPerformanceTracing = true
            #if os(iOS)
            // Privacy: don't attach screenshots or view hierarchy. (Sentry
            // never captures either on macOS.)
            options.attachScreenshot = false
            options.attachViewHierarchy = false
            #endif
        }
    }

    /// A Release build whose keychain probe found no access group puts
    /// ClerkKit back in the file keychain on the Mac, and the menu bar hangs
    /// return (#942); on iOS the widget can't share the session. The probe
    /// runs before Sentry starts, so it only logs, and this reports it once
    /// Sentry is up. Debug builds on the Mac never use the group.
    private static func reportMissingAccessGroup() {
        guard BuildKind.current == .release, SharedClerk.accessGroup == nil else { return }
        SentrySDK.capture(message: "Keychain access group unavailable") { scope in
            scope.setTag(value: "SharedClerk.accessGroup", key: "area")
            scope.setLevel(.error)
        }
    }

    #if os(iOS)
    private func registerBackgroundTasks() {
        BGTaskScheduler.shared.register(
            forTaskWithIdentifier: BackgroundSyncService.backgroundSyncTaskIdentifier,
            using: nil
        ) { task in
            Self.handleBackgroundSync(task: task)
        }
    }

    private static func handleBackgroundSync(task: BGTask) {
        guard let appRefreshTask = task as? BGAppRefreshTask else {
            task.setTaskCompleted(success: false)
            return
        }

        // Schedule the next refresh before doing work, so iOS can wake us again if needed
        scheduleBackgroundSync()

        let container = SharedModelContainer.shared
        let completion = BGTaskCompletionGuard(task: appRefreshTask)

        let workTask = Task { @MainActor in
            let sharedDefaults = UserDefaults(suiteName: BackgroundSyncService.appGroupSuiteName)
            if let defaults = sharedDefaults, let svc = BackgroundSyncService(sharedDefaults: defaults) {
                do {
                    try await svc.sync(modelContainer: container)
                    completion.complete(success: true)
                } catch {
                    // Timeouts and dropped connections are expected when syncing from a
                    // BGTask and are pure noise in Sentry — skip them like APIService and
                    // SyncService do. The task simply reports failure so iOS reschedules.
                    if !APIError.isTransientNetworkError(error) {
                        SentrySDK.capture(error: error) { scope in
                            scope.setTag(value: "background-sync", key: "area")
                        }
                    }
                    print("[BGTask] Sync error: \(error)")
                    completion.complete(success: false)
                }
            } else {
                completion.complete(success: false)
            }
        }

        appRefreshTask.expirationHandler = {
            workTask.cancel()
            completion.complete(success: false)
        }
    }

    private static func scheduleBackgroundSync() {
        let request = BGAppRefreshTaskRequest(identifier: BackgroundSyncService.backgroundSyncTaskIdentifier)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        do {
            try BGTaskScheduler.shared.submit(request)
        } catch {
            print("[BGTask] Failed to schedule background sync: \(error)")
        }
    }
    #endif

    var body: some Scene {
        #if os(macOS)
        // Settings only; see Mac/MacScenes.swift. The app itself is the menu
        // bar icon's popover, `MenuBarController`, started with `MacServices`.
        MacScenes()
        #else
        WindowGroup {
            #if DEBUG
            if let route = ScreenRoute.launch {
                // Screenshot runs: sample data, no sign-in, no real store.
                ScreenRouteRoot(route: route)
            } else {
                signedInRoot
            }
            #else
            signedInRoot
            #endif
        }
        #endif
    }

    #if os(iOS)
    private var signedInRoot: some View {
        RootView(syncService: syncService, preferencesService: preferencesService, feedbackService: feedbackService)
            .environment(Clerk.shared)
            .environment(authService)
            .onAppear {
                if syncService == nil {
                    let apiService = APIService(authService: authService)
                    syncService = SyncService(authService: authService)
                    syncService?.linkTitles = .onDevice()
                    preferencesService = UserPreferencesService(apiService: apiService, cache: .standard)
                    feedbackService = FeedbackService(apiService: apiService)
                }
            }
            .task {
                // Register app shortcuts on launch
                NylonShortcuts.updateAppShortcutParameters()
            }
            .modelContainer(SharedModelContainer.shared)
    }
    #endif
}

#if os(iOS)
/// The iPhone app's root: sign-in, then the phone shell. (The Mac has no
/// window of its own; see `MacSession`.)
struct RootView: View {
    @Environment(\.modelContext) private var modelContext
    @Environment(\.scenePhase) private var scenePhase
    @Environment(Clerk.self) private var clerk
    @Environment(AuthService.self) private var authService
    var syncService: SyncService?
    var preferencesService: UserPreferencesService?
    /// The admin-only feedback inbox; nil until the services exist.
    var feedbackService: FeedbackService?

    @State private var hasTriggeredInitialSync = false
    
    private var isSignedIn: Bool {
        clerk.user != nil
    }

    /// Maps the synced appearance preference to a SwiftUI color scheme.
    /// nil (for "system" or before preferences load) follows the device.
    private var preferredColorScheme: ColorScheme? {
        switch preferencesService?.theme {
        case "light": return .light
        case "dark": return .dark
        default: return nil
        }
    }

    var body: some View {
        Group {
            if clerk.client == nil {
                // Loading state
                ZStack {
                    Theme.Colors.canvas.ignoresSafeArea()
                    ProgressView()
                }
            } else if isSignedIn {
                if let syncService, let preferencesService {
                    ContentRoot()
                        .environment(syncService)
                        .environment(preferencesService)
                        .environment(feedbackService)
                        .onAppear {
                            syncService.setModelContext(modelContext)
                            triggerInitialSync()
                        }
                } else {
                    ZStack {
                        Theme.Colors.canvas.ignoresSafeArea()
                        ProgressView()
                    }
                }
            } else {
                SignInView()
            }
        }
        .preferredColorScheme(preferredColorScheme)
        .animation(.easeInOut, value: isSignedIn)
        .animation(.easeInOut, value: clerk.client != nil)
        .onChange(of: isSignedIn) { _, signedIn in
            if signedIn {
                SessionLifecycle.didSignIn(auth: authService)
                hasTriggeredInitialSync = false
                triggerInitialSync()
            } else {
                SessionLifecycle.didSignOut(sync: syncService, preferences: preferencesService)
                hasTriggeredInitialSync = false
            }
        }
        // Clerk has loaded and there's no session — the same condition that
        // puts `SignInView` on screen above: an explicit sign out, or a launch
        // whose stored session had expired or been revoked. Fires on appear
        // too, because `isSignedIn` starting false is not a change `onChange`
        // can see.
        .onChange(of: clerk.client != nil && !isSignedIn, initial: true) { _, isSignedOut in
            guard isSignedOut else { return }
            SessionLifecycle.isSignedOut(auth: authService, preferences: preferencesService)
        }
        .onReceive(NotificationCenter.default.publisher(for: .NSSystemTimeZoneDidChange)) { _ in
            guard isSignedIn else { return }
            Task { await preferencesService?.reportDeviceTimezone() }
        }
        .onChange(of: scenePhase) { _, newPhase in
            guard isSignedIn, let syncService else { return }

            switch newPhase {
            case .active:
                SessionLifecycle.becameActive(auth: authService, sync: syncService, preferences: preferencesService)
                // Recompute the badge on foreground so it crosses the day
                // boundary even without a sync round-trip.
                BadgeService.refresh(modelContext: modelContext)
            case .background, .inactive:
                syncService.disconnectWebSocket()
                // The app's single widget refresh, covering everything that
                // happened while it was open: edits made here, and anything a
                // sync pulled in from the web or another device. Leaving is
                // also the only moment any of it becomes visible — nobody sees
                // the Home Screen from inside the app — so refreshing per
                // mutation or per sync would buy nothing, and it kept WidgetKit
                // out of `SyncService.sync()`, which the test suite drives
                // dozens of times per run.
                WidgetRefresh.reload()
            @unknown default:
                break
            }
        }
    }
    
    private func triggerInitialSync() {
        guard !hasTriggeredInitialSync else { return }
        guard isSignedIn else { return }
        guard let syncService else { return }

        hasTriggeredInitialSync = true

        Task {
            await SessionLifecycle.initialSync(sync: syncService, preferences: preferencesService)
        }
    }
}

// MARK: - Private Helpers

/// Ensures BGTask.setTaskCompleted(success:) is called exactly once, even if both the
/// worker task and the expiration handler fire concurrently.
private final class BGTaskCompletionGuard: @unchecked Sendable {
    private let lock = NSLock()
    private var isComplete = false
    private let task: BGAppRefreshTask

    init(task: BGAppRefreshTask) {
        self.task = task
    }

    func complete(success: Bool) {
        lock.withLock {
            guard !isComplete else { return }
            isComplete = true
            task.setTaskCompleted(success: success)
        }
    }
}
#endif
