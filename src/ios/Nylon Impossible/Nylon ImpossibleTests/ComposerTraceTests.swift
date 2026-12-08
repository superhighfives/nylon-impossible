// Scratch diagnostic for #974. Not for merge.
#if os(iOS)
import SwiftUI
import UIKit
import XCTest
@testable import Nylon_Impossible

@MainActor
final class ComposerTraceTests: XCTestCase {
    @Observable final class Draft {
        var text = ""
        var added: [String] = []
        var log: [String] = []
    }

    private struct Host: View {
        @Bindable var draft: Draft
        @State private var chosen: String?
        @State private var focus = false

        var body: some View {
            Composer(
                text: $draft.text,
                lists: [],
                currentListId: nil,
                chosenListId: $chosen,
                focusRequested: $focus,
                onSubmit: { _, _ in
                    draft.log.append("submit(\(draft.text.debugDescription))")
                    draft.added.append(draft.text)
                    draft.text = ""
                }
            )
            .onChange(of: draft.text) { old, new in
                draft.log.append("text \(old.debugDescription)->\(new.debugDescription)")
            }
        }
    }

    private var window: UIWindow?

    override func tearDown() {
        window?.isHidden = true
        window = nil
        super.tearDown()
    }

    private func textView(in view: UIView) -> UITextView? {
        if let found = view as? UITextView { return found }
        return view.subviews.lazy.compactMap { self.textView(in: $0) }.first
    }

    /// Samples the field every 20ms for `seconds`, logging each change.
    private func watch(_ field: UITextView, _ draft: Draft, _ label: String, seconds: TimeInterval = 1) {
        var last: String? = "<unset>"
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            if field.text != last {
                last = field.text
                draft.log.append("[\(label)] field=\((field.text ?? "nil").debugDescription) marked=\(field.markedTextRange != nil)")
            }
            RunLoop.main.run(until: Date().addingTimeInterval(0.02))
        }
    }

    private func run(dictated: Bool, send: Bool = false) throws -> String {
        let draft = Draft()
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 400, height: 400)
        window.rootViewController = UIHostingController(rootView: Host(draft: draft))
        window.makeKeyAndVisible()
        self.window = window
        RunLoop.main.run(until: Date().addingTimeInterval(0.3))
        let field = try XCTUnwrap(textView(in: window))
        XCTAssertTrue(field.becomeFirstResponder())
        RunLoop.main.run(until: Date().addingTimeInterval(0.3))

        if dictated {
            field.setMarkedText("Composition", selectedRange: NSRange(location: 11, length: 0))
            watch(field, draft, "marked", seconds: 0.3)
            field.unmarkText()
            watch(field, draft, "unmarked", seconds: 0.3)
        } else {
            field.insertText("Composition")
            watch(field, draft, "typed", seconds: 0.3)
        }
        if send {
            // The send button: submit() hands the draft over and the host
            // clears it. No key reaches the field.
            draft.log.append("-- send")
            draft.added.append(draft.text)
            draft.text = ""
            watch(field, draft, "after-send")
        } else {
            draft.log.append("-- insert \\n")
            field.insertText("\n")
            watch(field, draft, "after-return")
        }
        draft.log.append("final draft=\(draft.text.debugDescription) field=\((field.text ?? "nil").debugDescription)")
        return draft.log.joined(separator: " | ")
    }

    /// After dictation, the draft is written as `writes` says (seconds to
    /// wait before each, then the value), as a send might clear it. `focus`
    /// drops the field's focus and takes it back after the writes.
    private func strategy(_ writes: [(TimeInterval, String)], focus: Bool = false) throws -> String {
        let draft = Draft()
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 400, height: 400)
        window.rootViewController = UIHostingController(rootView: Host(draft: draft))
        window.makeKeyAndVisible()
        self.window = window
        RunLoop.main.run(until: Date().addingTimeInterval(0.3))
        let field = try XCTUnwrap(textView(in: window))
        XCTAssertTrue(field.becomeFirstResponder())
        RunLoop.main.run(until: Date().addingTimeInterval(0.3))
        field.setMarkedText("Composition", selectedRange: NSRange(location: 11, length: 0))
        RunLoop.main.run(until: Date().addingTimeInterval(0.3))
        field.unmarkText()
        RunLoop.main.run(until: Date().addingTimeInterval(0.3))
        for (wait, value) in writes {
            if wait > 0 { RunLoop.main.run(until: Date().addingTimeInterval(wait)) }
            draft.text = value
        }
        if focus {
            RunLoop.main.run(until: Date().addingTimeInterval(0.01))
            _ = field.resignFirstResponder()
            RunLoop.main.run(until: Date().addingTimeInterval(0.01))
            _ = field.becomeFirstResponder()
        }
        watch(field, draft, "after", seconds: 1)
        let out = "final draft=\(draft.text.debugDescription) field=\((field.text ?? "nil").debugDescription) focused=\(field.isFirstResponder)"
        window.isHidden = true
        self.window = nil
        return out
    }

    /// The real resync, as `send` calls it, after dictation.
    private func realResync() throws -> String {
        let draft = Draft()
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 400, height: 400)
        window.rootViewController = UIHostingController(rootView: Host(draft: draft))
        window.makeKeyAndVisible()
        self.window = window
        RunLoop.main.run(until: Date().addingTimeInterval(0.3))
        let field = try XCTUnwrap(textView(in: window))
        XCTAssertTrue(field.becomeFirstResponder())
        RunLoop.main.run(until: Date().addingTimeInterval(0.3))
        field.setMarkedText("Composition", selectedRange: NSRange(location: 11, length: 0))
        RunLoop.main.run(until: Date().addingTimeInterval(0.3))
        field.unmarkText()
        RunLoop.main.run(until: Date().addingTimeInterval(0.3))
        draft.text = ""
        Composer.resync(text: Bindable(draft).text)
        watch(field, draft, "after", seconds: 1)
        let out = "final draft=\(draft.text.debugDescription) field=\((field.text ?? "nil").debugDescription)"
        window.isHidden = true
        self.window = nil
        return out
    }

    func testTraceSendStrategies() throws {
        let strategies: [(String, [(TimeInterval, String)], Bool)] = [
            ("b space 10ms apart", [(0, ""), (0.01, " "), (0.01, "")], false),
            ("r space 50ms apart", [(0, ""), (0.05, " "), (0.05, "")], false),
            ("c space then 150ms", [(0, ""), (0.01, " "), (0.15, "")], false),
            ("x letter 10ms apart", [(0, ""), (0.01, "x"), (0.01, "")], false),
            ("w space twice", [(0, ""), (0.01, " "), (0.01, ""), (0.15, " "), (0.01, "")], false),
            ("g clear, refocus", [(0, "")], true),
        ]
        var lines: [String] = []
        for (name, writes, focus) in strategies {
            var cleared = 0
            var last = ""
            for _ in 0..<5 {
                last = try strategy(writes, focus: focus)
                if last.contains("draft=\"\" field=\"\"") { cleared += 1 }
            }
            lines.append("<\(name)> \(cleared)/5 cleared, last: \(last)")
        }
        var real = 0
        var lastReal = ""
        for _ in 0..<5 {
            lastReal = try realResync()
            if lastReal.contains("draft=\"\" field=\"\"") { real += 1 }
        }
        lines.append("<real Composer.resync> \(real)/5 cleared, last: \(lastReal)")
        XCTFail("ROBUST: " + lines.joined(separator: " || "))
    }

    func testTraceDictatedReturn() throws {
        XCTFail("TRACE dictated: " + (try run(dictated: true)))
    }

    func testTraceDictatedSend() throws {
        XCTFail("TRACE dictated send: " + (try run(dictated: true, send: true)))
    }

    func testTraceTypedSend() throws {
        XCTFail("TRACE typed send: " + (try run(dictated: false, send: true)))
    }

    func testTraceTypedReturn() throws {
        XCTFail("TRACE typed: " + (try run(dictated: false)))
    }
}
#endif
