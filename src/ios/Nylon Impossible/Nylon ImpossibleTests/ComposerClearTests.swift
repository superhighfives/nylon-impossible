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
        /// The test's own, for the steps a button press doesn't reproduce.
        let resync: DraftResync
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
            .onChange(of: draft.text) { _, value in resync.draftChanged(to: value, $draft.text) }
        }
    }

    private var window: UIWindow?
    private let resync = DraftResync()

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

    /// Spin until the draft and the field are both empty, then a while
    /// longer, so a space the field writes back late is caught. CI's
    /// simulator can be minutes slow (#974), so the wait isn't a fixed one.
    private func settle(_ draft: Draft, _ field: UITextView) {
        let end = Date().addingTimeInterval(20)
        while Date() < end, !(draft.text.isEmpty && field.text.isEmpty) { spin(0.05) }
        spin(1)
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
        window.rootViewController = UIHostingController(rootView: Host(draft: draft, resync: resync))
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

    /// #973 itself: after dictation the field drops the clear, and keeps
    /// "Composition" as in the issue's screenshot. Pressing send through
    /// accessibility clears the field even without the fix, so this takes
    /// send's steps by hand: the host clears the draft, then the resync.
    /// The iPhone 17 Pro simulator drops the clear every time; CI's iPhone
    /// 18 Pro takes it (#974), so there this only checks nothing's left.
    func testDroppedClearIsWrittenAgain() throws {
        let (draft, field) = try focusedComposer()
        dictate("Composition", into: field)
        draft.text = ""
        spin()
        resync.afterSend(Bindable(draft).text)
        settle(draft, field)

        XCTAssertEqual(draft.text, "")
        XCTAssertEqual(field.text, "", "The added todo's words stayed in the field")
    }

    /// Dictate, then the real send button: the todo is added, the field is
    /// empty (no space left behind) and keeps focus.
    func testDictatedTodoClearsTheFieldOnSend() throws {
        let (draft, field) = try focusedComposer()
        dictate("Composition", into: field)
        XCTAssertTrue(try sendButton().accessibilityActivate())
        settle(draft, field)

        XCTAssertEqual(draft.added, ["Composition"])
        XCTAssertEqual(draft.text, "")
        XCTAssertEqual(field.text, "", "The added todo's words stayed in the field")
        XCTAssertTrue(field.isFirstResponder, "The field lost focus after send")
    }

    /// The resync never leaves its space behind when nothing was dictated.
    func testTypedTodoClearsTheFieldOnSend() throws {
        let (draft, field) = try focusedComposer()
        field.insertText("Composition")
        spin()
        XCTAssertTrue(try sendButton().accessibilityActivate())
        settle(draft, field)

        XCTAssertEqual(draft.added, ["Composition"])
        XCTAssertEqual(draft.text, "")
        XCTAssertEqual(field.text, "")
        XCTAssertTrue(field.isFirstResponder, "The field lost focus after send")
    }

    /// On CI the field wrote the space back after every timed clear had
    /// run, and kept it (#974). Each time it comes back, it's cleared.
    func testSpaceWrittenBackLateIsClearedAgain() throws {
        let (draft, field) = try focusedComposer()
        dictate("Composition", into: field)
        XCTAssertTrue(try sendButton().accessibilityActivate())
        settle(draft, field)
        // The field's late echo of the space.
        draft.text = " "
        settle(draft, field)

        XCTAssertEqual(draft.text, "")
        XCTAssertEqual(field.text, "")
    }

    /// Return clears without a resync.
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

    func testResyncLeavesWhatWasTypedSinceAlone() {
        var value = ""
        let text = Binding(get: { value }, set: { value = $0 })
        let resync = DraftResync()
        resync.afterSend(text)
        value = "N"
        resync.draftChanged(to: value, text)
        spin()

        XCTAssertEqual(value, "N")
    }

    /// Once something's typed it stands down: a space typed after that is
    /// the user's.
    func testResyncStandsDownOnceTyped() {
        var value = ""
        let text = Binding(get: { value }, set: { value = $0 })
        let resync = DraftResync()
        resync.afterSend(text)
        value = "N"
        resync.draftChanged(to: value, text)
        value = " "
        resync.draftChanged(to: value, text)
        spin(0.5)

        XCTAssertEqual(value, " ")
    }
}
#endif
