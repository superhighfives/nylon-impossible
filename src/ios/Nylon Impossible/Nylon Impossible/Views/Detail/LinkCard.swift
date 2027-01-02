//
//  LinkCard.swift
//  Nylon Impossible
//
//  A link in the detail sheet: favicon tile, title and domain, and a menu
//  with Copy URL, Show as URL or Show preview, Retry and Remove, in the web's
//  order and words (principle 5). Titles fetch on their own; Retry, offered
//  only when the fetch failed, re-runs the same processing.
//

import SwiftUI
#if os(macOS)
import AppKit
#else
import UIKit
#endif

struct LinkCard: View {
    let url: APITodoUrl
    /// Copy URL's "Copied" toast.
    let toasts: ToastCenter
    let onToggleShowPreview: () -> Void
    let onRetry: () -> Void
    let onRemove: () -> Void

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    /// A pending fetch untouched this long has almost certainly been lost.
    static let stalePending: TimeInterval = 30

    private var isFailed: Bool { Self.isFailed(url) }

    /// Failed, or pending so long the fetch has been lost: the card reads
    /// "Couldn’t fetch" and the menu offers Retry.
    static func isFailed(_ url: APITodoUrl, now: Date = Date()) -> Bool {
        url.fetchStatus == .failed
            || (url.fetchStatus == .pending && now.timeIntervalSince(url.updatedAt) > stalePending)
    }

    /// The menu's items, in order. The web's `LinkCard` has the same ones.
    enum MenuItem: Hashable {
        case copyURL, togglePreview, retry, remove
    }

    static func menuItems(for url: APITodoUrl, now: Date = Date()) -> [MenuItem] {
        isFailed(url, now: now)
            ? [.copyURL, .togglePreview, .retry, .remove]
            : [.copyURL, .togglePreview, .remove]
    }

    /// "Link options for visitlisboa.com": a todo can have several links,
    /// and VoiceOver has to tell their menus apart.
    static func menuLabel(for url: APITodoUrl) -> String {
        "Link options for \(LinkLabel.domain(url.url) ?? url.url)"
    }

    private var isPending: Bool { url.fetchStatus == .pending && !isFailed }

    private var domain: String { LinkLabel.domain(url.url) ?? url.url }

    private var title: String {
        if !url.showsPreview { return url.url }
        if isEmailLink(url.url) {
            return url.title.flatMap { $0.isEmpty ? nil : $0 } ?? "Email"
        }
        if isPending || isFailed { return domain }
        if socialUrlInfo(for: url.url) != nil, let author = parseSocialAuthor(url.title) {
            return author.handle.map { "\(author.name) \($0)" } ?? author.name
        }
        if let title = url.title, !title.isEmpty { return title }
        if let site = url.siteName, !site.isEmpty { return site }
        return domain
    }

    private var subtitle: String {
        if isPending { return "Fetching title…" }
        if isFailed { return "\(domain) · Couldn’t fetch" }
        if isEmailLink(url.url) { return url.siteName ?? "Gmail" }
        return domain
    }

    private var faviconURL: URL? { url.favicon.flatMap(URL.init(string:)) }

    private var fallbackFaviconURL: URL? {
        guard let host = URL(string: url.url)?.host,
              let encoded = host.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) else { return nil }
        return URL(string: "https://www.google.com/s2/favicons?domain=\(encoded)&sz=64")
    }

    var body: some View {
        HStack(spacing: Theme.Space.s3) {
            content
            menu
        }
        .padding(.leading, Theme.Space.s3)
        .padding(.vertical, Theme.Space.s2)
        .overlay(
            RoundedRectangle(cornerRadius: Theme.Radius.field, style: .continuous)
                .strokeBorder(Theme.Colors.hairline, lineWidth: 1)
        )
    }

    @ViewBuilder
    private var content: some View {
        let label = HStack(spacing: Theme.Space.s3) {
            tile
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .textStyle(Theme.Fonts.Role.control)
                    .fontWeight(.medium)
                    .foregroundStyle(Theme.Colors.ink)
                    .lineLimit(dynamicTypeSize.isAccessibilitySize ? 3 : 1)
                    .truncationMode(url.showsPreview ? .tail : .middle)
                Text(subtitle)
                    .textStyle(Theme.Fonts.Role.meta)
                    .foregroundStyle(isFailed ? Theme.Colors.overdue : Theme.Colors.inkMuted)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle())

        if let destination = URL(string: url.url) {
            Link(destination: destination) { label }
                .buttonStyle(.plain)
                .accessibilityHint("Opens the link")
        } else {
            label
        }
    }

    private var tile: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 8, style: .continuous)
                .fill(Theme.Colors.fill)
            if isPending {
                ProgressView().controlSize(.small)
            } else if isFailed {
                Image(systemName: Theme.Icon.error)
                    .foregroundStyle(Theme.Colors.overdue)
            } else {
                Text(domain.prefix(1).uppercased())
                    .font(.system(size: 13, weight: .bold))
                    .foregroundStyle(Theme.Colors.inkMuted)
                FaviconImage(primaryURL: faviconURL, fallbackURL: fallbackFaviconURL)
                    .frame(width: 18, height: 18)
            }
        }
        .frame(width: 32, height: 32)
        .accessibilityHidden(true)
    }

    /// Copy URL: the link's full address onto the pasteboard, and "Copied",
    /// as the web says. The pasteboard takes the string without failing, so
    /// there's no "Couldn’t copy" here.
    static func copy(
        _ address: String,
        toasts: ToastCenter,
        pasteboard: (String) -> Void = writeToPasteboard
    ) {
        pasteboard(address)
        toasts.show("Copied", action: nil)
    }

    static func writeToPasteboard(_ string: String) {
        #if os(macOS)
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(string, forType: .string)
        #else
        UIPasteboard.general.string = string
        #endif
    }

    private var menu: some View {
        Menu {
            ForEach(Self.menuItems(for: url), id: \.self) { item in
                switch item {
                case .copyURL:
                    Button { Self.copy(url.url, toasts: toasts) } label: {
                        Label("Copy URL", systemImage: "doc.on.doc")
                    }
                case .togglePreview:
                    Button(action: onToggleShowPreview) {
                        Label(
                            url.showsPreview ? "Show as URL" : "Show preview",
                            systemImage: url.showsPreview ? Theme.Icon.link : "text.below.photo"
                        )
                    }
                case .retry:
                    Button(action: onRetry) {
                        Label("Retry", systemImage: Theme.Icon.retry)
                    }
                case .remove:
                    Button(role: .destructive, action: onRemove) {
                        Label("Remove", systemImage: Theme.Icon.delete)
                    }
                }
            }
        } label: {
            Image(systemName: Theme.Icon.more)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(Theme.Colors.inkMuted)
                .frame(width: Theme.Space.rowMinHeight, height: Theme.Space.rowMinHeight)
                .contentShape(Rectangle())
        }
        .accessibilityLabel(Self.menuLabel(for: url))
    }
}
