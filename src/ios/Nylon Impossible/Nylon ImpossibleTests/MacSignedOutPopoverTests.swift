//
//  MacSignedOutPopoverTests.swift
//  Nylon ImpossibleTests
//
//  The menu bar popover signed out (#1028), checked from its pixels: the
//  sentence that used to sit over the button is only visible there.
//

#if os(macOS)
import AppKit
import SwiftUI
import Testing
@testable import Nylon_Impossible

@Suite("Menu bar popover, signed out")
@MainActor
struct MacSignedOutPopoverTests {
    @Test("It's one big Sign in button under the header, with no text")
    func oneBigButton() throws {
        let panel = QuickAddPanel.make(content: NSHostingView(rootView: ScreenRouteRoot(route: .menubarsignedout).fixedSize()))
        panel.appearance = NSAppearance(named: .aqua)
        defer { panel.close() }
        panel.contentView?.layoutSubtreeIfNeeded()
        let snapshot = try #require(MacFeedbackSnapshot.of(panel))
        #expect(snapshot.size.width == QuickAddView.width)
        let bitmap = NSBitmapImageRep(cgImage: snapshot.image)
        let scale = CGFloat(bitmap.pixelsWide) / snapshot.size.width

        func color(_ x: CGFloat, _ y: Int) -> NSColor? {
            bitmap.colorAt(x: Int(x * scale), y: y)?.usingColorSpace(.sRGB)
        }
        // Just inside the button's sides: yellow there means it's full width.
        let inset = Theme.Space.s4 + 2
        let button = (0..<bitmap.pixelsHigh).filter { y in
            [inset, QuickAddView.width - inset].allSatisfy { x in
                guard let color = color(x, y) else { return false }
                return color.redComponent > 0.9 && color.greenComponent > 0.8 && color.blueComponent < 0.5
            }
        }
        // Its rounded corners cost a few rows at these columns.
        let height = CGFloat(button.count) / scale
        #expect(height > SignInButton.height - 2 * Theme.Radius.field && height <= SignInButton.height)

        // Above it, the header is the only line with anything drawn.
        let top = try #require(button.first)
        let inked = (0..<top - Int(Theme.Radius.field * scale)).map { y in
            stride(from: inset, to: QuickAddView.width / 2, by: 1 / scale).contains { x in
                // Opaque only: the panel is clear around the popover.
                guard let color = color(x, y), color.alphaComponent > 0.9 else { return false }
                return color.brightnessComponent < 0.8
            }
        }
        let lines = zip([false] + inked, inked).filter { !$0 && $1 }.count
        #expect(lines == 1)
    }
}
#endif
