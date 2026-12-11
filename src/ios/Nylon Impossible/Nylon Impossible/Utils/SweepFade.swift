//
//  SweepFade.swift
//  Nylon Impossible
//
//  This week's fade: a title goes from `ink` towards `inkMuted` as the list
//  sweep gets close. The port of src/shared/src/sweep-fade.ts; both check
//  sweep-fade-fixtures.json, so the web and the iPhone fade a todo alike.
//

import SwiftUI

enum SweepFade {
    private static let day: TimeInterval = 86_400
    /// Full `ink` for this long after the todo enters This week.
    static let hold: TimeInterval = 2 * day
    /// When the sweep can move it: `inkMuted` from here on.
    static let end: TimeInterval = 7 * day

    /// From 0 (full `ink`) to 1 (`inkMuted`): held for 2 days, then even
    /// over the last 5. A todo with no entry time, or one dated ahead of
    /// this device's clock, doesn't fade.
    static func amount(listEnteredAt: Date?, now: Date) -> Double {
        guard let listEnteredAt else { return 0 }
        let age = now.timeIntervalSince(listEnteredAt)
        guard age > hold else { return 0 }
        return min(1, (age - hold) / (end - hold))
    }

    #if os(iOS)
    /// The title's colour, `amount` of the way from `ink` to `inkMuted`,
    /// resolved per trait collection, so dark mode and Increase Contrast
    /// mix their own values. It is never lighter than `inkMuted`.
    static func titleColor(_ amount: Double) -> Color {
        guard amount > 0 else { return Theme.Colors.ink }
        guard amount < 1 else { return Theme.Colors.inkMuted }
        return Color(uiColor: titleUIColor(amount))
    }

    static func titleUIColor(_ amount: Double) -> UIColor {
        let ink = UIColor(Theme.Colors.ink)
        let muted = UIColor(Theme.Colors.inkMuted)
        let weight = CGFloat(min(1, max(0, amount)))
        return UIColor { traits in
            var from = (red: CGFloat(0), green: CGFloat(0), blue: CGFloat(0), alpha: CGFloat(0))
            var to = from
            ink.resolvedColor(with: traits).getRed(&from.red, green: &from.green, blue: &from.blue, alpha: &from.alpha)
            muted.resolvedColor(with: traits).getRed(&to.red, green: &to.green, blue: &to.blue, alpha: &to.alpha)
            return UIColor(
                red: from.red + (to.red - from.red) * weight,
                green: from.green + (to.green - from.green) * weight,
                blue: from.blue + (to.blue - from.blue) * weight,
                alpha: from.alpha + (to.alpha - from.alpha) * weight
            )
        }
    }
    #else
    /// The Mac's popover shows only Today, which doesn't fade.
    static func titleColor(_ amount: Double) -> Color { Theme.Colors.ink }
    #endif
}
