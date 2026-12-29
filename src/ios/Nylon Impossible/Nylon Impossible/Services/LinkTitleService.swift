//
//  LinkTitleService.swift
//  Nylon Impossible
//
//  Better titles for link todos, written on the device by Apple's on-device
//  model (#1065). Two jobs, each tried once per todo, after the todo lands:
//
//  - Shorten: the API titled the todo from its link (a post's text, a page's
//    title) with more than 80 characters. The model rewrites it as a short
//    line, about 60 at most.
//  - Fetch: the API finished with the link and the todo still has its
//    placeholder ("Check x.com"). The device loads the page itself, in a web
//    view nobody sees, and titles the todo from what it reads. A sign-in wall
//    or an empty page leaves the placeholder.
//
//  The new title is saved like any rename, so it syncs and the web shows the
//  same words. A title the user typed or edited is never touched, nothing is
//  shown while it runs or when it fails, and without the model nothing runs.
//

import Foundation
import SwiftData

/// What a loaded page says: its title and the start of its visible text.
struct PageText: Equatable, Sendable {
    var title: String
    var text: String
}

/// The on-device model, behind a seam so tests can stand in for it.
@MainActor
protocol LinkTitleWriting {
    /// False on a device without the model, with Apple Intelligence off, or
    /// while the model is still downloading.
    var isAvailable: Bool { get }
    /// A short title for a title that runs long. Nil when it has none.
    func shorten(_ title: String) async -> String?
    /// A title for a page the device loaded. Nil when it has none.
    func title(for page: PageText) async -> String?
}

/// Loads a page in a web view nobody sees, signed in to nothing.
@MainActor
protocol PageReading {
    func read(_ url: URL) async -> PageText?
}

@MainActor
final class LinkTitleService {
    /// Over this, a title from a link is long, and worth shortening.
    static let longTitle = 80
    /// What the model is asked to stay within.
    static let shortTitle = 60

    enum Job: Equatable {
        case shorten(String)
        case fetch(URL)
    }

    private let writer: any LinkTitleWriting
    private let reader: any PageReading
    private var running = false

    /// Called after a pass that renamed something, to sync the renames.
    var onRenamed: (() -> Void)?

    init(writer: any LinkTitleWriting, reader: any PageReading) {
        self.writer = writer
        self.reader = reader
    }

    /// The real thing: Apple's on-device model and a hidden web view.
    static func onDevice() -> LinkTitleService {
        LinkTitleService(writer: OnDeviceTitleWriter(), reader: WebPageReader())
    }

    /// What, if anything, to do for this todo.
    static func job(for todo: TodoItem) -> Job? {
        // Only what the server has, open, and not tried here before.
        guard todo.isSynced, !todo.isSoftDeleted, !todo.isCompleted,
              !todo.linkTitleTried, !todo.urls.isEmpty else { return nil }
        if todo.titleFromLink, todo.title.count > longTitle {
            return .shorten(todo.title)
        }
        // The placeholder of a link the API has finished with.
        let finished = todo.urls
            .sorted { $0.position < $1.position }
            .first { isPlaceholder(todo.title, for: $0.url) && $0.fetchStatus != FetchStatus.pending.rawValue }
        if let finished, let url = URL(string: finished.url),
           let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" {
            return .fetch(url)
        }
        return nil
    }

    /// The titles made for a captured link, as the API's `isPlaceholderTitle`
    /// reads them: nothing, the link itself, or "Check {domain}".
    static func isPlaceholder(_ title: String, for link: String) -> Bool {
        let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return true }
        let withoutSlash = { (s: String) in s.hasSuffix("/") ? String(s.dropLast()) : s }
        if withoutSlash(trimmed) == withoutSlash(link.trimmingCharacters(in: .whitespacesAndNewlines)) {
            return true
        }
        guard URL(string: link)?.host != nil else { return false }
        return trimmed == TaskCreationService.titleFromURL(link)
    }

    /// One pass over the store: each todo with a job gets its one go.
    func run(in context: ModelContext) async {
        guard !running, writer.isAvailable else { return }
        running = true
        defer { running = false }

        var descriptor = FetchDescriptor<TodoItem>(
            predicate: #Predicate { $0.isSynced && !$0.isSoftDeleted && !$0.isCompleted && !$0.linkTitleTried }
        )
        descriptor.relationshipKeyPathsForPrefetching = [\.urls]
        let candidates = (try? context.fetch(descriptor)) ?? []

        var renamed = false
        for todo in candidates {
            guard let job = Self.job(for: todo) else { continue }
            let before = todo.title
            let written = await title(for: job)
            guard !todo.isGone else { continue }
            todo.linkTitleTried = true
            // Only over the title it read: an edit made while the model
            // worked is the user's, and stays.
            if let written, todo.title == before, written != before {
                todo.rename(to: written)
                renamed = true
            }
            try? context.save()
        }
        if renamed { onRenamed?() }
    }

    private func title(for job: Job) async -> String? {
        switch job {
        case .shorten(let long):
            return Self.cleaned(await writer.shorten(long))
        case .fetch(let url):
            guard let page = await reader.read(url), !Self.saysNothing(page) else { return nil }
            return Self.cleaned(await writer.title(for: page))
        }
    }

    /// The model's answer as a title: one line, no quotes or closing full
    /// stop, starting with a capital (Settled "Case"). Nil for no answer, the
    /// model's "NONE", or a line that's still long.
    static func cleaned(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let line = raw
            .components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .first { !$0.isEmpty } ?? ""
        var title = line
            .split(whereSeparator: \.isWhitespace)
            .joined(separator: " ")
            .trimmingCharacters(in: CharacterSet(charactersIn: "\"'“”‘’`*"))
            .trimmingCharacters(in: .whitespaces)
        if title.lowercased().hasPrefix("title:") {
            title = String(title.dropFirst("title:".count)).trimmingCharacters(in: .whitespaces)
        }
        while title.hasSuffix("."), !title.hasSuffix("...") { title.removeLast() }
        guard !title.isEmpty, title.uppercased() != "NONE", title.count <= longTitle else { return nil }
        return title.prefix(1).uppercased() + title.dropFirst()
    }

    /// A page with nothing to name the link by: next to no text, or a sign-in
    /// wall (X's "Log in / Sign up", a site that wants JavaScript or a
    /// human check).
    static func saysNothing(_ page: PageText) -> Bool {
        let text = page.text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        if text.count < 40 { return true }
        let walls = [
            "log in", "sign in", "sign up", "create an account", "javascript is not available",
            "enable javascript", "verify you are human", "access denied", "are you a robot"
        ]
        let lowered = text.lowercased()
        return text.count < 1_500 && walls.contains { lowered.contains($0) }
    }
}
