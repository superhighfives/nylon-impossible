//
//  ToastLayoutTests.swift
//  Nylon ImpossibleTests
//
//  The toast's Undo outline sits inside the pill, inset from its trailing
//  edge as it is from the top and bottom (#881). It used to run past the
//  pill's end: the action's 44pt target frame shrank below the outline's
//  width, and the outline spilled out of it on both sides.
//

#if os(iOS)
import SwiftUI
import Testing
import UIKit
@testable import Nylon_Impossible

@Suite("Toast layout")
@MainActor
struct ToastLayoutTests {
    private let scale: CGFloat = 3

    /// The phone toast as ContentView lays it out: across the composer's
    /// width on a 430pt iPhone, in dark mode, as in the report.
    private func render(_ text: String) throws -> CGImage {
        let toasts = ToastCenter()
        toasts.duration = .seconds(3600)
        toasts.show(text, action: {})
        let view = ToastView(toasts: toasts)
            .frame(width: 430)
            .padding(.vertical, Theme.Space.rowMinHeight)
            .environment(\.colorScheme, .dark)
            .environment(\.dynamicTypeSize, .large)
        let renderer = ImageRenderer(content: view)
        renderer.scale = scale
        return try #require(renderer.cgImage)
    }

    private struct Pixel { let r, g, b, a: Double }

    private func pixels(_ image: CGImage) -> (Int, Int) -> Pixel {
        let width = image.width, height = image.height
        var data = [UInt8](repeating: 0, count: width * height * 4)
        let context = CGContext(
            data: &data, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        )!
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        return { x, y in
            let i = (y * width + x) * 4
            let a = Double(data[i + 3]) / 255
            guard a > 0 else { return Pixel(r: 0, g: 0, b: 0, a: 0) }
            return Pixel(r: Double(data[i]) / 255 / a, g: Double(data[i + 1]) / 255 / a, b: Double(data[i + 2]) / 255 / a, a: a)
        }
    }

    /// Opaque brand yellow: the pill's fill.
    private func isFill(_ p: Pixel) -> Bool { p.a > 0.95 && p.r > 0.8 && p.g > 0.7 && p.b < 0.5 }
    /// Opaque dark ink: the text and the action's outline (the shadow is
    /// black at 18%, so it never counts).
    private func isInk(_ p: Pixel) -> Bool { p.a > 0.9 && p.r < 0.5 && p.g < 0.5 }

    private func hasFill(_ image: CGImage) -> Bool {
        let pixel = pixels(image)
        return (0..<image.height).contains { y in (0..<image.width).contains { isFill(pixel($0, y)) } }
    }

    @Test("Undo's outline ends inside the pill, inset as at the top and bottom", arguments: ["Deleted", "Done"])
    func outlineInsidePill(text: String) async throws {
        // ImageRenderer sometimes snapshots before the toast's insertion
        // has settled and returns an empty image (CI, 2026-11-30), so ask
        // again until the pill is there.
        var image = try render(text)
        for _ in 0..<10 where !hasFill(image) {
            try await Task.sleep(for: .milliseconds(100))
            image = try render(text)
        }
        let pixel = pixels(image)
        let width = image.width, height = image.height

        // The pill's rows: those that cross yellow.
        let rows = (0..<height).filter { y in (0..<width).contains { isFill(pixel($0, y)) } }
        let top = try #require(rows.first), bottom = try #require(rows.last)
        let middle = (top + bottom) / 2

        // Across the middle row: the pill's last yellow pixel, and the
        // last ink pixel (the outline's trailing side).
        let pillRight = try #require((0..<width).last { isFill(pixel($0, middle)) })
        let inkRight = try #require((0..<width).last { isInk(pixel($0, middle)) })

        // Down the outline's trailing side: where its top meets the pill.
        let outlineColumn = inkRight - Int(Theme.ToastAction.radius * scale) - 2
        let outlineTop = try #require((top...bottom).first { isInk(pixel(outlineColumn, $0)) })

        let trailingInset = Double(pillRight - inkRight) / scale
        let topInset = Double(outlineTop - top) / scale

        #expect(trailingInset >= Double(Theme.Space.s1) - 1, "Undo's outline is \(trailingInset)pt from the pill's end")
        #expect(abs(trailingInset - topInset) <= 1.5, "Undo's outline is \(trailingInset)pt from the pill's end but \(topInset)pt from its top")
    }
}
#endif
