import SwiftUI

/// Motion tokens from docs/DESIGN.md. Keyboard-driven changes stay instant.
enum Motion {
    static let enter = Animation.timingCurve(0.23, 1, 0.32, 1, duration: 0.22)
    static let quick = Animation.timingCurve(0.23, 1, 0.32, 1, duration: 0.12)
    static let press = Animation.timingCurve(0.23, 1, 0.32, 1, duration: 0.16)
    static let reduced = Animation.easeOut(duration: 0.15)

    static func curve(reduce: Bool) -> Animation { reduce ? reduced : enter }

    /// New content rises 8pt and fades in; old content only fades.
    static func swap(reduce: Bool) -> AnyTransition {
        .asymmetric(insertion: reduce ? .opacity : .opacity.combined(with: .offset(y: 8)), removal: .opacity)
    }
}

/// Swaps content when `value` changes. Only this subtree animates, so charts
/// and lists elsewhere never animate their layout.
struct ContentSwap<Value: Hashable>: ViewModifier {
    let value: Value
    @Environment(\.accessibilityReduceMotion) private var reduce

    func body(content: Content) -> some View {
        ZStack(alignment: .top) {
            content.id(value).transition(Motion.swap(reduce: reduce))
        }.animation(Motion.curve(reduce: reduce), value: value)
    }
}

/// Press feedback for flat controls that have none of their own.
struct PressStyle: ButtonStyle {
    @Environment(\.accessibilityReduceMotion) private var reduce

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(!reduce && configuration.isPressed ? 0.97 : 1)
            .animation(Motion.press, value: configuration.isPressed)
    }
}
