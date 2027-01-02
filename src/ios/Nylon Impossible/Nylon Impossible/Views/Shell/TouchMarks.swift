//
//  TouchMarks.swift
//  Nylon Impossible
//
//  DEBUG only: `-NylonTouches YES` draws a soft mark wherever a finger
//  touches, for the landing page's iPhone clips (#1081). A simulator
//  recording shows no touches, and a clip without them doesn't show what
//  makes it move. The mark matches the wide clips' (src/marketing/
//  landing-clips.ts): a disc in the ink colour that sinks a little while
//  pressed, with a ring that spreads from the press.
//
//  The marks are drawn in a window of their own, above the app's, that
//  never takes a touch. A recognizer on each of the app's windows watches
//  the touches without claiming them, so every tap still lands where it
//  would.
//

#if os(iOS) && DEBUG
import SwiftUI
import UIKit

extension ScreenRoute {
    /// `-NylonTouches YES`: draw a mark at each touch (TouchMarks.swift).
    static var showsTouches: Bool {
        UserDefaults.standard.bool(forKey: "NylonTouches")
    }
}

@MainActor
enum TouchMarks {
    private static var overlays: [ObjectIdentifier: UIWindow] = [:]

    /// Start drawing marks over `scene`'s windows, when the launch asks.
    static func install(in scene: UIWindowScene) {
        guard ScreenRoute.showsTouches, overlays[ObjectIdentifier(scene)] == nil else { return }
        let overlay = PassthroughWindow(windowScene: scene)
        overlay.windowLevel = .alert + 1
        overlay.isUserInteractionEnabled = false
        overlay.backgroundColor = .clear
        overlay.overrideUserInterfaceStyle = ScreenRoute.forcesDark ? .dark : .light
        let root = UIViewController()
        root.view.backgroundColor = .clear
        root.view.isUserInteractionEnabled = false
        overlay.rootViewController = root
        overlay.isHidden = false
        overlays[ObjectIdentifier(scene)] = overlay
        watch(scene, drawingIn: root.view)
    }

    /// SwiftUI makes its window after the scene connects, and the keyboard
    /// and some sheets get windows of their own, so keep looking for new ones.
    private static func watch(_ scene: UIWindowScene, drawingIn view: UIView) {
        for window in scene.windows where !(window is PassthroughWindow) {
            let watched = window.gestureRecognizers?.contains { $0 is TouchMarkRecognizer } ?? false
            if !watched { window.addGestureRecognizer(TouchMarkRecognizer(canvas: view)) }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak scene, weak view] in
            guard let scene, let view else { return }
            watch(scene, drawingIn: view)
        }
    }
}

/// Never the target of a touch: they all go to the app's windows below.
private final class PassthroughWindow: UIWindow {
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? { nil }
}

/// Sees every touch in its window and never recognizes, so it claims,
/// delays or cancels none of them.
private final class TouchMarkRecognizer: UIGestureRecognizer, UIGestureRecognizerDelegate {
    private weak var canvas: UIView?
    private var marks: [ObjectIdentifier: TouchMark] = [:]

    init(canvas: UIView) {
        self.canvas = canvas
        super.init(target: nil, action: nil)
        cancelsTouchesInView = false
        delaysTouchesBegan = false
        delaysTouchesEnded = false
        delegate = self
    }

    func gestureRecognizer(
        _ gestureRecognizer: UIGestureRecognizer,
        shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
    ) -> Bool { true }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        guard let canvas else { return }
        for touch in touches {
            let mark = TouchMark()
            canvas.addSubview(mark)
            mark.center = touch.location(in: canvas)
            mark.press()
            marks[ObjectIdentifier(touch)] = mark
        }
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        guard let canvas else { return }
        for touch in touches {
            marks[ObjectIdentifier(touch)]?.center = touch.location(in: canvas)
        }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        lift(touches)
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
        lift(touches)
    }

    private func lift(_ touches: Set<UITouch>) {
        for touch in touches {
            marks.removeValue(forKey: ObjectIdentifier(touch))?.lift()
        }
        // Stays "possible" while any finger is down, then fails, so it
        // never blocks another recognizer.
        if marks.isEmpty { state = .failed }
    }

    override func reset() {
        super.reset()
        for mark in marks.values { mark.lift() }
        marks.removeAll()
    }
}

/// One finger's mark: a soft disc, and a ring that spreads from the press.
private final class TouchMark: UIView {
    private static let size: CGFloat = 44
    private let dot = UIView()
    private let ring = UIView()

    init() {
        super.init(frame: CGRect(x: 0, y: 0, width: Self.size, height: Self.size))
        isUserInteractionEnabled = false
        // Resolved for the launch's appearance: the mark isn't in a window yet.
        let traits = UITraitCollection(userInterfaceStyle: ScreenRoute.forcesDark ? .dark : .light)
        let ink = UIColor(Theme.Colors.ink).resolvedColor(with: traits)
        for layer in [dot, ring] {
            layer.frame = bounds
            layer.layer.cornerRadius = Self.size / 2
            layer.isUserInteractionEnabled = false
            addSubview(layer)
        }
        dot.backgroundColor = ink.withAlphaComponent(0.22)
        dot.layer.borderWidth = 1.5
        dot.layer.borderColor = ink.withAlphaComponent(0.38).cgColor
        dot.layer.shadowColor = UIColor.black.cgColor
        dot.layer.shadowOpacity = 0.12
        dot.layer.shadowRadius = 4
        dot.layer.shadowOffset = CGSize(width: 0, height: 2)
        ring.layer.borderWidth = 1.5
        ring.layer.borderColor = ink.withAlphaComponent(0.45).cgColor
        alpha = 0
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func press() {
        dot.transform = .identity
        ring.transform = CGAffineTransform(scaleX: 0.8, y: 0.8)
        ring.alpha = 1
        UIView.animate(withDuration: Theme.Motion.fast) {
            self.alpha = 1
            self.dot.transform = CGAffineTransform(scaleX: 0.78, y: 0.78)
        }
        UIView.animate(withDuration: 0.48, delay: 0, options: [.curveEaseOut]) {
            self.ring.transform = CGAffineTransform(scaleX: 2.1, y: 2.1)
            self.ring.alpha = 0
        }
    }

    func lift() {
        UIView.animate(withDuration: Theme.Motion.slow, delay: 0.08, options: [.curveEaseOut]) {
            self.dot.transform = .identity
            self.alpha = 0
        } completion: { _ in
            self.removeFromSuperview()
        }
    }
}
#endif
