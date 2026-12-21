//
//  Theme+Wide.swift
//  Nylon Impossible
//
//  The Mac popover's measurements and type roles, alongside Theme+Phone: the
//  wide scale (Body 15) the web board uses too. Like the phone roles they're
//  built on the generated `Theme.Fonts.Style`, so they scale with Dynamic Type.
//

import SwiftUI

extension Theme {
    /// Fixed measurements of the wide layout (the Mac popover).
    enum Wide {
        /// The rows' gutter: their checkboxes line up with the composer's "+".
        static let gutter = Theme.Space.s4
        /// How far a row's fill reaches past its content on each side, which
        /// leaves `space.2` between the fill and the popover's edge.
        static let fillReach = Theme.Space.s2
        /// Between rows, always, so a hovered row's fill never touches a
        /// selected neighbour's.
        static let rowGap = Theme.Space.s1
        /// The popover panel's corner radius (continuous), the one the
        /// titled panel it replaced had.
        static let panelRadius: CGFloat = 16
    }
}

extension Theme.Fonts.Role {
    /// A todo's title in a popover row.
    static let rowTitleWide = Theme.Fonts.Wide.rowTitle
    /// Wide body: the popover's composer.
    static let bodyWide = Theme.Fonts.Wide.body
}

extension EnvironmentValues {
    /// True inside the Mac popover, where rows use the wide type scale, the
    /// wide gutter and a pointer hover tint.
    @Entry var isWideLayout = false
    /// True while the selection last moved by keyboard: the selected row adds
    /// a bar inside its fill. A click selects with the fill alone.
    @Entry var selectsByKeyboard = false
}
