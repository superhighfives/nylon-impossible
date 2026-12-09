//
//  Composer+HandlePull.swift
//  Nylon Impossible
//

import CoreGraphics
import Foundation

extension Composer {
    /// How the composer answers a drag on its grabber (#985): the card
    /// follows the finger with a rubber band, never more than `reach` either
    /// way, and a release more than `threshold` down hides the keyboard.
    enum HandlePull {
        /// The furthest the card moves, up or down, in points.
        static let reach: CGFloat = 10
        /// How far down the finger has to go before letting go hides the
        /// keyboard.
        static let threshold: CGFloat = 12

        /// The card's offset for a drag of `translation` points: close to
        /// the finger at first, then easing towards `reach`.
        static func offset(_ translation: CGFloat) -> CGFloat {
            let eased = reach * (1 - exp(-abs(translation) / reach))
            return translation < 0 ? -eased : eased
        }

        /// Whether letting go here hides the keyboard.
        static func hidesKeyboard(_ translation: CGFloat) -> Bool {
            translation > threshold
        }
    }
}
