//
//  AccountSheet.swift
//  Nylon Impossible
//
//  What the avatar opens: who you are, then Settings and Sign out — and, for
//  an admin, Send feedback. Settings, like Send feedback, closes this sheet
//  and opens its own: a push inside a sheet that changes height jumped its
//  navigation bar once the push ended (#907). Done is its own page, the
//  check beside the avatar.
//

import SwiftUI

struct AccountSheet: View {
    let name: String
    let initials: String
    let imageURL: URL?
    let actions: TodoActions
    let onSignOut: () -> Void
    /// Closes this sheet and opens Settings in its own.
    let onSettings: () -> Void
    /// Opens the feedback sheet; nil hides the row (not an admin).
    var onFeedback: (() -> Void)?

    @Environment(UserPreferencesService.self) private var preferences

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 6) {
                identity
                row("Settings", action: onSettings)
                if let onFeedback {
                    row("Send feedback", action: onFeedback)
                }
                row("Sign out", action: onSignOut)
            }
            .padding(.horizontal, Theme.Space.s4)
            .padding(.top, Theme.Space.s4)
        }
        .scrollBounceBehavior(.basedOnSize)
        .background(Theme.Colors.canvas)
        .overlay(alignment: .bottom) {
            ToastView(toasts: actions.toasts)
                .padding(.bottom, Theme.Space.s4)
        }
        .toastMagicTap(actions.toasts)
    }

    private var identity: some View {
        HStack(spacing: Theme.Space.s3) {
            AvatarView(imageURL: imageURL, initials: initials, size: 40)
            VStack(alignment: .leading, spacing: 2) {
                Text(name)
                    .textStyle(Theme.Fonts.Role.body)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Colors.ink)
                Text(preferences.timezoneAuto ? "Timezone set from this device" : "Timezone: \(TimezoneLabel.text(preferences.timezone))")
                    .textStyle(Theme.Fonts.Role.meta)
                    .foregroundStyle(Theme.Colors.inkMuted)
            }
        }
        .padding(.horizontal, Theme.Space.s3)
        .padding(.bottom, Theme.Space.s3)
        .accessibilityElement(children: .combine)
    }

    private func row(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                Text(title)
                    .textStyle(Theme.Fonts.Role.body)
                    .fontWeight(.medium)
                    .foregroundStyle(Theme.Colors.ink)
                Spacer()
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 52)
            .background(Theme.Colors.fill, in: RoundedRectangle(cornerRadius: Theme.Radius.field, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

enum TimezoneLabel {
    /// "America/New_York" → "America/New York".
    static func text(_ zone: String) -> String {
        zone.replacingOccurrences(of: "_", with: " ")
    }
}
