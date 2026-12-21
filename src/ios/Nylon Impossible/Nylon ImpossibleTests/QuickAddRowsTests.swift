//
//  QuickAddRowsTests.swift
//  Nylon ImpossibleTests
//
//  The popover's rows, measured from their pixels (#1030): even margins with
//  nothing in them, the keyboard bar inside the fill, a gap between filled
//  neighbours, and titles that line up with the composer's "Add".
//

#if os(macOS)
import AppKit
import SwiftData
import SwiftUI
import Testing
@testable import Nylon_Impossible

@Suite("Popover rows: margins, bar and gap")
@MainActor
struct QuickAddRowsTests {
    /// A light rendering of something the popover's width, read as grey
    /// levels and measured in points.
    private struct Shot {
        let width: Int, height: Int
        /// Pixels per point.
        let scale: Int
        let grey: [UInt8]

        init(_ image: CGImage) throws {
            width = image.width
            height = image.height
            scale = image.width / Int(QuickAddView.width)
            var data = [UInt8](repeating: 0, count: width * height * 4)
            let context = try #require(CGContext(
                data: &data, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            ))
            context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
            grey = (0..<width * height).map { data[$0 * 4 + 1] }
        }

        func at(_ x: Int, _ y: Int) -> UInt8 { grey[y * width + x] }
        /// Anything but the white canvas.
        func isDrawn(_ x: Int, _ y: Int) -> Bool { at(x, y) < 252 }
        /// The bar, the checkbox's outline or text, not the soft fill.
        func isInk(_ x: Int, _ y: Int) -> Bool { at(x, y) < 160 }

        /// Where the columns that `match` anywhere start and end, looking
        /// only within `points`.
        func columns(
            _ points: Range<Int> = 0..<Int(QuickAddView.width), where match: (Int, Int) -> Bool
        ) -> (start: Double, end: Double)? {
            let hits = (points.lowerBound * scale..<points.upperBound * scale)
                .filter { x in (0..<height).contains { match(x, $0) } }
            guard let first = hits.first, let last = hits.last else { return nil }
            return (Double(first) / Double(scale), Double(last + 1) / Double(scale))
        }
    }

    /// Left of the checkbox, the checkbox, and the title.
    private static let leading = 0..<15
    private static let checkbox = 15..<48
    private static let title = 48..<Int(QuickAddView.width)

    private func shot(_ view: some View) throws -> Shot {
        let renderer = ImageRenderer(content: view
            .frame(width: QuickAddView.width)
            .background(Theme.Colors.canvas)
            .environment(\.isWideLayout, true)
            .environment(\.selectsByKeyboard, true)
            .environment(\.colorScheme, .light))
        renderer.scale = 2
        return try Shot(#require(renderer.cgImage))
    }

    /// The popover's own rows, with the first `selected` of them selected.
    private func rows(_ titles: [String], selected: Int) throws -> Shot {
        let container = try ModelContainer(
            for: TodoItem.self, TodoUrl.self, TodoListModel.self,
            configurations: ModelConfiguration(isStoredInMemoryOnly: true)
        )
        let todos = titles.map { TodoItem(title: $0, userId: "user") }
        todos.forEach(container.mainContext.insert)
        let actions = TodoActions()
        actions.configure(context: container.mainContext) {}
        let filled = Set(todos.prefix(selected).map(\.id))
        return try withExtendedLifetime(container) {
            try shot(QuickAddRows(todos: todos, actions: actions, isSelected: { filled.contains($0.id) }))
        }
    }

    @Test("A selected row's fill is 8pt from both edges, with nothing outside it")
    func margins() throws {
        let row = try rows(["Add docs"], selected: 1)
        let drawn = try #require(row.columns(where: row.isDrawn))
        #expect(drawn.start == 8)
        #expect(Double(QuickAddView.width) - drawn.end == 8)
    }

    @Test("The keyboard bar is 3pt wide, 2pt inside the fill and 3pt clear of the checkbox")
    func bar() throws {
        let row = try rows(["Add docs"], selected: 1)
        // Left of the checkbox, the only ink is the bar.
        let bar = try #require(row.columns(Self.leading, where: row.isInk))
        #expect(bar.start == 10)
        #expect(bar.end == 13)
        let checkbox = try #require(row.columns(Self.checkbox, where: row.isInk))
        #expect(checkbox.start == 16)
    }

    @Test("Selecting a row doesn't move its content")
    func contentStays() throws {
        let plain = try rows(["Add docs"], selected: 0)
        let selected = try rows(["Add docs"], selected: 1)
        #expect(plain.height == selected.height)
        #expect(plain.columns(Self.leading, where: plain.isDrawn) == nil)
        for range in [Self.checkbox, Self.title] {
            let before = try #require(plain.columns(range, where: plain.isInk))
            let after = try #require(selected.columns(range, where: selected.isInk))
            #expect(before == after)
        }
    }

    @Test("Two filled neighbours have 4pt of canvas between them")
    func gap() throws {
        let both = try rows(["Add docs", "Add tests"], selected: 2)
        // Down the middle of the fill's empty trailing end.
        let x = (Int(QuickAddView.width) - 20) * both.scale
        let filled = (0..<both.height).filter { both.isDrawn(x, $0) }
        let first = try #require(filled.first), last = try #require(filled.last)
        let canvas = (first...last).filter { !both.isDrawn(x, $0) }
        #expect(canvas.count == 4 * both.scale)
    }

    /// Both start with an "A", so their ink starts alike. The composer's a
    /// text field, which only a window draws.
    @Test("Titles start where the composer's \"Add\" does, 56pt in")
    func titlesLineUpWithAdd() throws {
        let row = try rows(["Add docs"], selected: 0)
        let title = try #require(row.columns(Self.title, where: row.isInk))

        let composer = Composer(
            text: .constant(""), lists: [], currentListId: nil, chosenListId: .constant(nil),
            focusRequested: .constant(false), onSubmit: { _, _ in }, style: .inline,
            menuBarKeys: true, offersChips: false
        )
        .padding(.horizontal, Theme.Space.s4)
        .frame(width: QuickAddView.width)
        .background(Theme.Colors.canvas)
        .environment(\.isWideLayout, true)
        let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: QuickAddView.width, height: 44), styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.appearance = NSAppearance(named: .aqua)
        window.contentView = NSHostingView(rootView: composer)
        defer { window.close() }
        window.contentView?.layoutSubtreeIfNeeded()
        let field = try Shot(#require(MacFeedbackSnapshot.of(window)).image)
        let add = try #require(field.columns(Self.title, where: field.isInk))

        #expect(abs(title.start - 56) <= 1, "The title starts at \(title.start)pt")
        #expect(abs(add.start - 56) <= 1, "Add starts at \(add.start)pt")
    }
}
#endif
