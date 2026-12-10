//
//  ComposerClearTests.swift
//  Nylon ImpossibleTests
//
//  #973: a dictated todo was added but its words stayed in the composer.
//  Dictation commits its text as marked text; the field then dropped the
//  clear. These host the real Composer and drive its UITextView the way
//  dictation does.
//

#if os(iOS)
import SwiftUI
import UIKit
import XCTest
import Darwin
@testable import Nylon_Impossible

@MainActor
final class ComposerClearTests: XCTestCase {
    @Observable final class Draft {
        var text = ""
        var added: [String] = []
        var focusRequested = false
    }

    private struct Host: View {
        @Bindable var draft: Draft
        @State private var chosen: String?

        var body: some View {
            Composer(
                text: $draft.text,
                lists: [],
                currentListId: nil,
                chosenListId: $chosen,
                focusRequested: $draft.focusRequested,
                onSubmit: { _, _ in
                    draft.added.append(draft.text)
                    draft.text = ""
                }
            )
        }
    }

    private var window: UIWindow?

    override func tearDown() {
        window?.isHidden = true
        window = nil
        super.tearDown()
    }

    /// Let the main run loop go for `seconds`. One `run(until:)` returns
    /// after the first event it handles, so a later step could land after
    /// the test had already looked.
    private func spin(_ seconds: TimeInterval = 0.3) {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            RunLoop.main.run(until: min(end, Date().addingTimeInterval(0.02)))
        }
    }

    private func textView(in view: UIView) -> UITextView? {
        if let found = view as? UITextView { return found }
        return view.subviews.lazy.compactMap { self.textView(in: $0) }.first
    }

    /// The composer in a window, its field focused.
    private func focusedComposer() throws -> (Draft, UITextView) {
        let draft = Draft()
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 400, height: 400)
        window.rootViewController = UIHostingController(rootView: Host(draft: draft))
        window.makeKeyAndVisible()
        self.window = window
        spin()
        let field = try XCTUnwrap(textView(in: window))
        XCTAssertTrue(field.becomeFirstResponder())
        spin()
        return (draft, field)
    }

    /// Dictation: the words arrive marked, then are committed.
    private func dictate(_ words: String, into field: UITextView) {
        field.setMarkedText(words, selectedRange: NSRange(location: words.count, length: 0))
        spin()
        field.unmarkText()
        spin()
    }

    /// SwiftUI builds its accessibility tree only for an assistive client,
    /// so a unit test has no send button to find. Turning on automation
    /// accessibility (what XCUITest does; AccessibilitySnapshot does it the
    /// same way) builds it.
    override class func setUp() {
        super.setUp()
        guard let lib = dlopen("/usr/lib/libAccessibility.dylib", RTLD_NOW),
              let symbol = dlsym(lib, "_AXSSetAutomationEnabled") else { return }
        typealias SetEnabled = @convention(c) (Int32) -> Void
        unsafeBitCast(symbol, to: SetEnabled.self)(1)
    }

    /// The composer's own send button, found the way VoiceOver finds it,
    /// so the send tests run `send` itself.
    private func sendButton() throws -> NSObject {
        let window = try XCTUnwrap(window)
        return try XCTUnwrap(element(labeled: "Add todo", in: window), "No send button")
    }

    private func element(labeled label: String, in node: NSObject) -> NSObject? {
        if node.accessibilityLabel == label { return node }
        var children = (node.accessibilityElements ?? []).compactMap { $0 as? NSObject }
        let count = node.accessibilityElementCount()
        if count != NSNotFound {
            children += (0..<count).compactMap { node.accessibilityElement(at: $0) as? NSObject }
        }
        children += (node as? UIView)?.subviews ?? []
        return children.lazy.compactMap { self.element(labeled: label, in: $0) }.first
    }

    /// #973: dictate, then send. Without the refocus the field kept
    /// "Composition", as in the issue's screenshot.
    func testDictatedTodoClearsTheFieldOnSend() throws {
        let (draft, field) = try focusedComposer()
        dictate("Composition", into: field)
        XCTAssertTrue(try sendButton().accessibilityActivate())
        spin(1)
        // The field on screen now, in case taking focus back rebuilt it.
        let shown = try XCTUnwrap(textView(in: try XCTUnwrap(window)))

        XCTAssertEqual(draft.added, ["Composition"])
        XCTAssertEqual(draft.text, "")
        XCTAssertEqual(shown.text, "", "The added todo's words stayed in the field")
        XCTAssertTrue(shown.isFirstResponder, "The field lost focus after send")
    }

    func testTypedTodoClearsTheFieldOnSend() throws {
        let (draft, field) = try focusedComposer()
        field.insertText("Composition")
        spin()
        XCTAssertTrue(try sendButton().accessibilityActivate())
        spin(1)
        // The field on screen now, in case taking focus back rebuilt it.
        let shown = try XCTUnwrap(textView(in: try XCTUnwrap(window)))

        XCTAssertEqual(draft.added, ["Composition"])
        XCTAssertEqual(draft.text, "")
        XCTAssertEqual(shown.text, "")
        XCTAssertTrue(shown.isFirstResponder, "The field lost focus after send")
    }

    /// Return clears without a refocus.
    func testDictatedTodoClearsTheFieldOnReturn() throws {
        let (draft, field) = try focusedComposer()
        dictate("Composition", into: field)
        field.insertText("\n")
        spin()

        XCTAssertEqual(draft.added, ["Composition"])
        XCTAssertEqual(draft.text, "")
        XCTAssertEqual(field.text, "")
    }

    func testTypedTodoStillClearsTheField() throws {
        let (draft, field) = try focusedComposer()
        field.insertText("Composition")
        spin()
        field.insertText("\n")
        spin()

        XCTAssertEqual(draft.added, ["Composition"])
        XCTAssertEqual(draft.text, "")
        XCTAssertEqual(field.text, "")
    }
}
#endif
