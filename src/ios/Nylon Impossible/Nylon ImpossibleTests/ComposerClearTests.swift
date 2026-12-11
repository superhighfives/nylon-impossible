//
//  ComposerClearTests.swift
//  Nylon ImpossibleTests
//
//  #973: a dictated todo was added but its words stayed in the composer.
//  Dictation commits its text as marked text; the field then dropped the
//  clear. These host the real Composer and drive its UITextView.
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
        /// Runs after each add, once the draft is cleared.
        @ObservationIgnored var afterSubmit: () -> Void = {}
    }

    private struct Host: View {
        @Bindable var draft: Draft
        /// The test's own, for the steps a button press doesn't reproduce.
        let reach: FieldReach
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
                    draft.afterSubmit()
                }
            )
            .background(FieldReach.Anchor(reach: reach))
        }
    }

    private var window: UIWindow?
    private let reach = FieldReach()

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

    /// `spin(seconds)`, then up to `slack` more until `done` holds. A slow
    /// CI simulator gets the extra time; the minimum still catches a step
    /// that puts the words back after the field first looks right.
    private func spin(_ seconds: TimeInterval, thenUntil done: () -> Bool, slack: TimeInterval = 5) {
        spin(seconds)
        let end = Date().addingTimeInterval(slack)
        while !done(), Date() < end { spin(0.05) }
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
        window.rootViewController = UIHostingController(rootView: Host(draft: draft, reach: reach))
        window.makeKeyAndVisible()
        self.window = window
        // A loaded CI simulator can take longer than one spin to lay out.
        spin(0.3) { self.textView(in: window) != nil }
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

    /// #973's state: the draft is cleared but the field keeps the sent
    /// words, as in the issue's screenshot. Dictation doesn't leave the
    /// field there on iOS 27's simulator, so this puts the words back
    /// behind SwiftUI's back once SwiftUI has cleared the field. Only
    /// `send` then clears it: with the button calling `submit`, this fails.
    func testStaleFieldIsClearedBySend() throws {
        let (draft, field) = try focusedComposer()
        field.insertText("Composition")
        spin()
        draft.afterSubmit = { [weak field] in
            DispatchQueue.main.async { field?.text = "Composition" }
        }

        XCTAssertTrue(try sendButton().accessibilityActivate())
        spin(1) { draft.added == ["Composition"] && !field.hasText }

        XCTAssertEqual(draft.added, ["Composition"])
        XCTAssertEqual(draft.text, "")
        XCTAssertEqual(field.text, "", "The added todo's words stayed in the field")
    }

    /// Something typed is the draft: the field is left alone.
    func testATypedDraftIsLeftAlone() throws {
        let (draft, field) = try focusedComposer()
        field.insertText("N")
        spin()
        reach.clearIfStale(draft: draft.text)
        spin()

        XCTAssertEqual(draft.text, "N")
        XCTAssertEqual(field.text, "N")
    }

    /// Dictate, then the real send button: the todo is added, the field is
    /// empty and keeps focus. On iOS 27's simulator dictation doesn't leave
    /// the field stale, so this passes without the fix too;
    /// `testStaleFieldIsClearedBySend` is the one that needs it.
    func testDictatedTodoClearsTheFieldOnSend() throws {
        let (draft, field) = try focusedComposer()
        dictate("Composition", into: field)
        XCTAssertTrue(try sendButton().accessibilityActivate())
        spin(1) { draft.added == ["Composition"] && !field.hasText && field.isFirstResponder }

        XCTAssertEqual(draft.added, ["Composition"])
        XCTAssertEqual(draft.text, "")
        XCTAssertEqual(field.text, "", "The added todo's words stayed in the field")
        XCTAssertTrue(field.isFirstResponder, "The field lost focus after send")
    }

    func testTypedTodoClearsTheFieldOnSend() throws {
        let (draft, field) = try focusedComposer()
        field.insertText("Composition")
        spin()
        XCTAssertTrue(try sendButton().accessibilityActivate())
        spin(1) { draft.added == ["Composition"] && !field.hasText && field.isFirstResponder }

        XCTAssertEqual(draft.added, ["Composition"])
        XCTAssertEqual(draft.text, "")
        XCTAssertEqual(field.text, "")
        XCTAssertTrue(field.isFirstResponder, "The field lost focus after send")
    }

    /// Return clears on its own.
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
