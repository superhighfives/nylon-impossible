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

    /// Wait the whole time: one run(until:) returns after the first event.
    private func wait(_ seconds: TimeInterval) {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end { RunLoop.main.run(until: min(end, Date().addingTimeInterval(0.01))) }
    }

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

    /// Dictate, let it settle for `settle`, then clear as `writes` says
    /// (seconds to wait before each, then the value), or with the real
    /// resync, or by dropping and taking back focus. True if it cleared.
    private func clears(settle: TimeInterval, writes: [(TimeInterval, String)], resync: Bool = false, refocus: Bool = false) throws -> Bool {
        let draft = Draft()
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 400, height: 400)
        window.rootViewController = UIHostingController(rootView: Host(draft: draft))
        window.makeKeyAndVisible()
        self.window = window
        wait(0.3)
        let field = try XCTUnwrap(textView(in: window))
        XCTAssertTrue(field.becomeFirstResponder())
        wait(0.3)
        field.setMarkedText("Composition", selectedRange: NSRange(location: 11, length: 0))
        wait(0.3)
        field.unmarkText()
        wait(settle)
        for (pause, value) in writes {
            if pause > 0 { wait(pause) }
            draft.text = value
        }
        if resync { Composer.resync(text: Bindable(draft).text) }
        if refocus {
            wait(0.02)
            _ = field.resignFirstResponder()
            wait(0.02)
            _ = field.becomeFirstResponder()
        }
        wait(0.6)
        let cleared = draft.text.isEmpty && field.text == ""
        window.isHidden = true
        self.window = nil
        return cleared
    }

    /// Dictate, settle, clear, then run `variant` with a binding and the
    /// draft. True if the field and draft end empty.
    private func variantClears(settle: TimeInterval, _ variant: (Binding<String>, Draft) -> Void) throws -> Bool {
        let draft = Draft()
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 400, height: 400)
        window.rootViewController = UIHostingController(rootView: Host(draft: draft))
        window.makeKeyAndVisible()
        self.window = window
        wait(0.3)
        let field = try XCTUnwrap(textView(in: window))
        XCTAssertTrue(field.becomeFirstResponder())
        wait(0.3)
        field.setMarkedText("Composition", selectedRange: NSRange(location: 11, length: 0))
        wait(0.3)
        field.unmarkText()
        wait(settle)
        draft.text = ""
        variant(Bindable(draft).text, draft)
        wait(0.8)
        let cleared = draft.text.isEmpty && field.text == ""
        window.isHidden = true
        self.window = nil
        return cleared
    }

    func testTraceVariants() throws {
        let variants: [(String, (Binding<String>, Draft) -> Void)] = [
            ("real resync", { text, _ in Composer.resync(text: text) }),
            ("asyncAfter, direct writes", { _, draft in
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                    draft.text = " "
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { draft.text = "" }
                }
            }),
            ("asyncAfter, binding, no guards", { text, _ in
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                    text.wrappedValue = " "
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { text.wrappedValue = "" }
                }
            }),
            ("asyncAfter, binding, 150ms", { text, _ in
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                    guard text.wrappedValue.isEmpty else { return }
                    text.wrappedValue = " "
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                        if text.wrappedValue == " " { text.wrappedValue = "" }
                    }
                }
            }),
            ("Task.sleep, binding", { text, _ in
                Task { @MainActor in
                    try? await Task.sleep(for: .milliseconds(50))
                    guard text.wrappedValue.isEmpty else { return }
                    text.wrappedValue = " "
                    try? await Task.sleep(for: .milliseconds(50))
                    if text.wrappedValue == " " { text.wrappedValue = "" }
                }
            }),
            ("run loop waits, binding", { text, _ in
                self.wait(0.05)
                text.wrappedValue = " "
                self.wait(0.05)
                text.wrappedValue = ""
            }),
        ]
        var lines: [String] = []
        for settle in [0.3, 1.0] {
            for (name, variant) in variants {
                var n = 0
                for _ in 0..<10 {
                    if try variantClears(settle: settle, variant) { n += 1 }
                }
                lines.append("<settle \(settle) \(name)> \(n)/10")
            }
        }
        XCTFail("VARIANTS: " + lines.joined(separator: " || "))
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
