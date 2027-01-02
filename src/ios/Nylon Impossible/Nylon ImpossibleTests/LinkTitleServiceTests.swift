import Testing
import Foundation
import SwiftData
@testable import Nylon_Impossible

/// The on-device model, stubbed: what it would answer, and what it was asked.
@MainActor
private final class StubWriter: LinkTitleWriting {
    var isAvailable = true
    var answer: String? = "Short title"
    private(set) var shortened: [String] = []
    private(set) var pages: [PageText] = []

    func shorten(_ title: String) async -> String? {
        shortened.append(title)
        return answer
    }

    func title(for page: PageText) async -> String? {
        pages.append(page)
        return answer
    }
}

@MainActor
private final class StubReader: PageReading {
    var page: PageText?
    private(set) var read: [URL] = []

    func read(_ url: URL) async -> PageText? {
        read.append(url)
        return page
    }
}

@Suite("LinkTitleService (#1065)")
@MainActor
struct LinkTitleServiceTests {
    static let longPost = String(
        repeating: "A post that keeps going well past the point where it reads as a title. ", count: 3
    ).trimmingCharacters(in: .whitespaces)
    static let longHeadline =
        "The quiet, decades-long effort to map every lighthouse on the Atlantic coast, and what it found along the way"

    static let article = PageText(
        title: "Field notes",
        text: String(repeating: "An article about tide pools and the creatures that live in them. ", count: 10)
    )
    static let signInWall = PageText(
        title: "X",
        text: "Don’t miss what’s happening. People on X are the first to know. Log in Sign up"
    )

    private let container: ModelContainer
    private var context: ModelContext { container.mainContext }

    init() throws {
        container = try ModelContainer(
            for: TodoItem.self, TodoUrl.self,
            configurations: ModelConfiguration(isStoredInMemoryOnly: true)
        )
    }

    /// A todo as a sync left it: on the server, with one link.
    @discardableResult
    private func seed(
        title: String,
        url: String,
        fromLink: Bool,
        fetchStatus: FetchStatus = .fetched,
        notes: String? = nil
    ) throws -> TodoItem {
        let todo = TodoItem(title: title, userId: "user_1")
        todo.titleFromLink = fromLink
        todo.itemNotes = notes
        todo.isSynced = true
        context.insert(todo)
        let link = TodoUrl(
            id: UUID().uuidString, url: url, title: nil, itemDescription: nil, siteName: nil,
            favicon: nil, image: nil, position: "a0", fetchStatus: fetchStatus.rawValue,
            fetchedAt: nil, createdAt: Date(), updatedAt: Date()
        )
        context.insert(link)
        todo.urls = [link]
        try context.save()
        return todo
    }

    private func service(_ writer: StubWriter, _ reader: StubReader? = nil) -> LinkTitleService {
        LinkTitleService(writer: writer, reader: reader ?? StubReader())
    }

    /// What the next sync would send for this todo.
    private func queued(_ todo: TodoItem) throws -> TodoChange? {
        let sync = SyncService(authService: MockAuthService(), apiService: MockAPIService())
        sync.setModelContext(context)
        return try sync.gatherLocalChanges(userId: "user_1")
            .first { $0.id == todo.id.uuidString.lowercased() }
    }

    // MARK: - Shorten

    @Test("Shortens a long X post's title, once, and queues the rename for sync")
    func shortensLongPost() async throws {
        let todo = try seed(title: Self.longPost, url: "https://x.com/someone/status/123", fromLink: true)
        let writer = StubWriter()
        writer.answer = "A post that runs long"
        let titles = service(writer)
        var renames = 0
        titles.onRenamed = { renames += 1 }

        await titles.run(in: context)

        #expect(writer.shortened == [Self.longPost])
        #expect(todo.title == "A post that runs long")
        #expect(todo.titleFromLink == false)
        #expect(try queued(todo)?.title == "A post that runs long")
        #expect(renames == 1)

        // Once: a second pass, even with the flag back, leaves it.
        todo.title = Self.longPost
        todo.titleFromLink = true
        todo.isSynced = true
        await titles.run(in: context)
        #expect(writer.shortened.count == 1)
    }

    @Test("Shortens a long page title from another site")
    func shortensLongHeadline() async throws {
        let todo = try seed(title: Self.longHeadline, url: "https://example.com/lighthouses", fromLink: true)
        let writer = StubWriter()
        writer.answer = "Mapping the Atlantic's lighthouses"

        await service(writer).run(in: context)

        #expect(todo.title == "Mapping the Atlantic's lighthouses")
        #expect(todo.isSynced == false)
    }

    @Test("Never rewrites a typed or edited title, or one of 80 characters or fewer, and leaves notes alone")
    func leavesOtherTitles() async throws {
        let typed = try seed(title: Self.longPost, url: "https://x.com/a/status/1", fromLink: false, notes: "Mine")
        let edited = try seed(title: Self.longHeadline, url: "https://example.com/a", fromLink: true, notes: "Also mine")
        edited.rename(to: Self.longHeadline + " (edited)")
        edited.isSynced = true
        let eighty = String(repeating: "x", count: 80)
        let short = try seed(title: eighty, url: "https://example.com/b", fromLink: true)
        let writer = StubWriter()

        await service(writer).run(in: context)

        #expect(writer.shortened.isEmpty)
        #expect(typed.title == Self.longPost)
        #expect(edited.title == Self.longHeadline + " (edited)")
        #expect(short.title == eighty)
        #expect(typed.itemNotes == "Mine")
        #expect(edited.itemNotes == "Also mine")
        #expect(typed.isSynced && edited.isSynced && short.isSynced)
    }

    @Test("Keeps the title when the model's answer is still long, or NONE")
    func keepsTitleOnUselessAnswer() async throws {
        let todo = try seed(title: Self.longPost, url: "https://x.com/a/status/1", fromLink: true)
        let writer = StubWriter()
        writer.answer = Self.longHeadline

        await service(writer).run(in: context)

        #expect(todo.title == Self.longPost)
        #expect(todo.isSynced)
        #expect(LinkTitleService.cleaned("NONE") == nil)
        #expect(LinkTitleService.cleaned("\"tide pools, up close.\"\n") == "Tide pools, up close")
    }

    // MARK: - Unavailable

    @Test("Without the model, nothing is rewritten and nothing is fetched")
    func unavailableDoesNothing() async throws {
        let long = try seed(title: Self.longPost, url: "https://x.com/a/status/1", fromLink: true)
        let placeholder = try seed(title: "Check x.com", url: "https://x.com/someone", fromLink: false)
        let writer = StubWriter()
        writer.isAvailable = false
        let reader = StubReader()
        reader.page = Self.article

        await service(writer, reader).run(in: context)

        #expect(writer.shortened.isEmpty)
        #expect(writer.pages.isEmpty)
        #expect(reader.read.isEmpty)
        #expect(long.title == Self.longPost)
        #expect(placeholder.title == "Check x.com")
        // Not spent: once the model is there, they get their go.
        #expect(!long.linkTitleTried && !placeholder.linkTitleTried)
    }

    // MARK: - Fetch

    @Test("Titles a placeholder todo from the page the device loads")
    func fetchesPlaceholder() async throws {
        let todo = try seed(title: "Check example.com", url: "https://example.com/tide-pools", fromLink: false)
        let writer = StubWriter()
        writer.answer = "Life in tide pools"
        let reader = StubReader()
        reader.page = Self.article

        await service(writer, reader).run(in: context)

        #expect(reader.read == [URL(string: "https://example.com/tide-pools")!])
        #expect(writer.pages == [Self.article])
        #expect(todo.title == "Life in tide pools")
        #expect(try queued(todo)?.title == "Life in tide pools")
    }

    @Test("Keeps the placeholder behind a sign-in wall")
    func keepsPlaceholderBehindWall() async throws {
        let todo = try seed(title: "Check x.com", url: "https://x.com/someone", fromLink: false)
        let writer = StubWriter()
        let reader = StubReader()
        reader.page = Self.signInWall

        await service(writer, reader).run(in: context)

        #expect(reader.read.count == 1)
        #expect(writer.pages.isEmpty)
        #expect(todo.title == "Check x.com")
        #expect(todo.isSynced)
        #expect(todo.linkTitleTried)
    }

    @Test("Waits for the API to finish with the link before loading it")
    func waitsForAPI() async throws {
        let todo = try seed(title: "Check example.com", url: "https://example.com/a", fromLink: false, fetchStatus: .pending)
        let reader = StubReader()
        reader.page = Self.article

        await service(StubWriter(), reader).run(in: context)

        #expect(reader.read.isEmpty)
        #expect(todo.title == "Check example.com")
        #expect(!todo.linkTitleTried)
    }

    @Test("A sync brings titleFromLink down from the server")
    func syncCarriesFlag() throws {
        let remote = APITodo(
            id: UUID().uuidString, userId: "user_1", title: Self.longPost, titleFromLink: true,
            completed: false, createdAt: Date(), updatedAt: Date()
        )
        let todo = TodoItem(remote: remote, id: UUID(uuidString: remote.id)!, userId: "user_1")
        #expect(todo.titleFromLink)
        #expect(todo.matches(remote: remote))
        let renamed = APITodo(
            id: remote.id, userId: "user_1", title: "Short", titleFromLink: false,
            completed: false, createdAt: Date(), updatedAt: Date()
        )
        todo.apply(remote: renamed)
        #expect(!todo.titleFromLink)
    }
}
