//
//  PlatformShimTests.swift
//  Nylon ImpossibleTests
//
//  The platform shims: the App Group each platform uses, the device idiom (feedback's),
//  the font line height, the keychain query, and — on macOS — that the
//  generated Theme resolves its colours from the window's appearance
//  (light, dark and Increase Contrast) and that Archivo is registered.
//

import Foundation
import SwiftUI
import Testing
import ClerkKit
@testable import Nylon_Impossible
#if os(macOS)
import AppKit
#endif

@Suite("Platform shims")
@MainActor
struct PlatformShimTests {
    @Test("The App Group is iOS-style on iOS and Team-prefixed on macOS")
    func appGroupIdentifier() {
        #if os(macOS)
        #expect(AppGroup.identifier == "TGHU37N6EX.com.superhighfives.Nylon-Impossible")
        #expect(AppGroup.identifier.hasPrefix(AppGroup.teamIdentifier + "."))
        #else
        #expect(AppGroup.identifier == "group.com.superhighfives.Nylon-Impossible")
        #endif
        // The background sync service reads the same suite as everything else.
        #expect(BackgroundSyncService.appGroupSuiteName == AppGroup.identifier)
    }

    @Test("The device idiom is the Mac or the phone: there's no iPad app")
    func deviceIdiom() {
        #if os(macOS)
        #expect(FeedbackContext.Idiom.current == .mac)
        #else
        #expect(FeedbackContext.Idiom.current == .phone)
        #endif
    }

    @Test("A font's line height is at least its size")
    func lineHeight() {
        let font = Theme.Fonts.Wide.body.baseFont
        #expect(font.nylonLineHeight >= font.pointSize)
        #expect(font.nylonLineHeight < font.pointSize * 2)
    }

    @Test("Haptics and assistive-technology checks are callable everywhere")
    func callable() {
        Haptics.lightImpact()
        _ = AssistiveTechnology.isRunning
    }

    #if os(macOS)
    @Test("The keychain uses the data protection keychain on macOS")
    func keychainQuery() {
        let query = KeychainHelper.baseQuery(key: "k")
        #expect(query[kSecUseDataProtectionKeychain as String] as? Bool == true)
        #expect(query[kSecAttrAccount as String] as? String == "k")
    }

    /// #942: a probe in the file keychain can't report the access group, so
    /// ClerkKit would get none and stay in the file keychain.
    @Test("Clerk's access-group probe uses the data protection keychain on macOS")
    func accessGroupProbeQuery() {
        let query = SharedClerk.accessGroupProbeQuery()
        #expect(query[kSecUseDataProtectionKeychain as String] as? Bool == true)
        #expect(query[kSecAttrService as String] as? String == "\(SharedClerk.service).access-group-probe")
    }

    /// #942: without the shared group, ClerkKit writes the session to the
    /// file keychain on the main thread, which hung the menu bar.
    @Test("A Mac Release build gives ClerkKit the shared access group")
    func clerkKeychainRelease() {
        let group = "TGHU37N6EX.com.superhighfives.Nylon-Impossible.shared"
        let config = Nylon_ImpossibleApp.clerkKeychainConfig(for: .release, accessGroup: group)
        #expect(config.service == "com.superhighfives.Nylon-Impossible")
        #expect(config.accessGroup == group)
        // Outside tests it's exactly `SharedClerk.keychainConfig`.
        let shipped = Nylon_ImpossibleApp.clerkKeychainConfig(for: .release)
        #expect(shipped.service == SharedClerk.keychainConfig.service)
        #expect(shipped.accessGroup == SharedClerk.keychainConfig.accessGroup)
    }

    @Test("A Mac Debug build keeps its own service, with no access group")
    func clerkKeychainDebug() {
        let config = Nylon_ImpossibleApp.clerkKeychainConfig(for: .debug, accessGroup: "TGHU37N6EX.com.superhighfives.Nylon-Impossible.shared")
        #expect(config.service.hasPrefix(Nylon_ImpossibleApp.clerkDebugKeychainService))
        #expect(config.service != SharedClerk.service)
        #expect(config.accessGroup == nil)
        // Read twice in one launch, it's the same service.
        #expect(Nylon_ImpossibleApp.clerkKeychainConfig(for: .debug).service == config.service)
    }

    @Test("A screen route or ad-hoc-signed Debug launch gets a fresh, empty service")
    func clerkKeychainDebugIsolated() {
        let shared = Nylon_ImpossibleApp.clerkDebugKeychainService
        #expect(Nylon_ImpossibleApp.clerkDebugKeychainService(isolated: false) == shared)
        let first = Nylon_ImpossibleApp.clerkDebugKeychainService(isolated: true)
        let second = Nylon_ImpossibleApp.clerkDebugKeychainService(isolated: true)
        #expect(first.hasPrefix(shared + "."))
        #expect(first != second)
    }

    @Test("Archivo is registered from the app bundle on macOS")
    func archivoRegistered() {
        let font = Theme.Fonts.Role.masthead.baseFont
        #expect(font.familyName == Theme.Fonts.displayFontFamily)
        #expect(font.pointSize == 46)
    }

    /// The colour a token draws with under a given window appearance.
    private func hex(_ color: Color, _ appearance: NSAppearance.Name) throws -> UInt32 {
        try hex(NSColor(color), appearance)
    }

    private func hex(_ color: NSColor, _ appearance: NSAppearance.Name) throws -> UInt32 {
        let appearance = try #require(NSAppearance(named: appearance))
        var resolved: NSColor?
        appearance.performAsCurrentDrawingAppearance {
            resolved = color.usingColorSpace(.sRGB)
        }
        let rgb = try #require(resolved)
        let r = UInt32((rgb.redComponent * 255).rounded())
        let g = UInt32((rgb.greenComponent * 255).rounded())
        let b = UInt32((rgb.blueComponent * 255).rounded())
        return r << 16 | g << 8 | b
    }

    @Test("Theme colours follow light and dark on macOS")
    func themeAppearances() throws {
        #expect(try hex(Theme.Colors.ink, .aqua) == 0x202020)
        #expect(try hex(Theme.Colors.ink, .darkAqua) == 0xEEEEEE)
        #expect(try hex(Theme.Colors.canvas, .darkAqua) == 0x111111)
        // The brand fill doesn't change with appearance.
        #expect(try hex(Theme.Colors.brand, .darkAqua) == 0xFFE629)
    }

    /// Increase Contrast reaches a Mac window as a high-contrast variant of
    /// its appearance, which only the system can create — `NSAppearance(named:)`
    /// hands back plain Aqua for those names — so the choice itself is checked
    /// here, with the ink token's values.
    @Test("Increase Contrast picks the high-contrast variant")
    func themeHighContrast() {
        func ink(dark: Bool, high: Bool) -> UInt32 {
            Theme.Colors.hex(
                light: 0x202020, dark: 0xEEEEEE, lightHighContrast: 0x000000, darkHighContrast: 0xFFFFFF,
                isDark: dark, isHighContrast: high
            )
        }
        #expect(ink(dark: false, high: false) == 0x202020)
        #expect(ink(dark: true, high: false) == 0xEEEEEE)
        #expect(ink(dark: false, high: true) == 0x000000)
        #expect(ink(dark: true, high: true) == 0xFFFFFF)
        // A token without contrast variants keeps its plain light/dark pair.
        let canvas = Theme.Colors.hex(
            light: 0xFFFFFF, dark: 0x111111, lightHighContrast: nil, darkHighContrast: nil,
            isDark: true, isHighContrast: true
        )
        #expect(canvas == 0x111111)
    }
    #endif
}

/// #689: the iOS app is iPhone-only, and the Apple board's screenshot routes
/// went with the board.
@Suite("iPhone only")
struct PhoneOnlyTests {
    #if os(iOS)
    @Test("The app declares the iPhone family only")
    func deviceFamily() {
        let family = Bundle.main.object(forInfoDictionaryKey: "UIDeviceFamily") as? [Int]
        #expect(family == [1])
    }
    #endif

    @Test("The board's screenshot routes are gone")
    func boardRoutesGone() {
        for name in ["board", "column", "inspector", "menu", "keys", "shortcuts"] {
            #expect(ScreenRoute(rawValue: name) == nil, "\(name) is still a route")
        }
        #expect(ScreenRoute(rawValue: "today") != nil)
        #expect(ScreenRoute(rawValue: "menubar") != nil)
    }
}
