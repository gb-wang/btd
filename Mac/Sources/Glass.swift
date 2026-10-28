import SwiftUI

/// A quiet, low-saturation mesh (ink blue, dusk plum, a trace of teal) that
/// drifts over minutes, enough light for the glass without pulling the eye.
/// Still under Reduce Motion.
struct EveningGradient: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        TimelineView(.animation(minimumInterval: 2, paused: reduceMotion)) { context in
            let t = reduceMotion ? 0 : context.date.timeIntervalSinceReferenceDate / 45
            let dx = Float(sin(t)) * 0.05, dy = Float(cos(t * 0.8)) * 0.04
            MeshGradient(
                width: 3, height: 3,
                points: [
                    [0, 0], [0.5, 0], [1, 0],
                    [0, 0.5], [0.42 + dx, 0.48 + dy], [1, 0.5],
                    [0, 1], [0.55 - dx, 1], [1, 1],
                ],
                colors: [
                    Color(hex: 0x1B2340), Color(hex: 0x1C1E36), Color(hex: 0x231C30),
                    Color(hex: 0x131B2E), Color(hex: 0x12152A), Color(hex: 0x1C1726),
                    Color(hex: 0x0F1C22), Color(hex: 0x0D101C), Color(hex: 0x110E18),
                ]
            )
        }
        .overlay {
            // A soft lift behind the figure row and a falloff toward the floor.
            RadialGradient(colors: [Color(hex: 0x8C98E6).opacity(0.07), .clear],
                           center: .init(x: 0.4, y: 0.05), startRadius: 0, endRadius: 720)
            LinearGradient(colors: [.clear, .black.opacity(0.22)], startPoint: .center, endPoint: .bottom)
        }
        .ignoresSafeArea()
    }
}

/// Native glass for floating instruments. Regular glass keeps labels legible
/// on the quiet ground; no extra blur or painted highlight competes with it.
struct FloatingGlass: ViewModifier {
    @Environment(\.accessibilityReduceTransparency) private var opaque
    @Environment(\.colorSchemeContrast) private var contrast
    var radius: CGFloat = 20
    var airy = false
    @ViewBuilder func body(content: Content) -> some View {
        if opaque || contrast == .increased {
            content.background(Linear.elevated, in: RoundedRectangle(cornerRadius: radius))
                .overlay(RoundedRectangle(cornerRadius: radius).strokeBorder(Color.white.opacity(0.12)))
        } else {
            content.glassEffect(.regular.tint(.white.opacity(airy ? 0.02 : 0.04)),
                                in: RoundedRectangle(cornerRadius: radius))
                .shadow(color: .black.opacity(0.22), radius: 24, y: 12)
        }
    }
}

struct FloatingPanel<Content: View, Trailing: View>: View {
    let title: String
    var count: Int? = nil
    @ViewBuilder var trailing: Trailing
    @ViewBuilder var content: Content
    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Text(title).font(Typo.sn(13, .semibold))
                if let count { Text("\(count)").foregroundStyle(Linear.silver).monospacedDigit() }
                Spacer()
                trailing
            }.padding(.horizontal, 16).frame(height: 42)
            Rectangle().fill(Color.white.opacity(0.09)).frame(height: 1)
            content
        }.clipShape(RoundedRectangle(cornerRadius: 20)).modifier(FloatingGlass())
    }
}
extension FloatingPanel where Trailing == EmptyView {
    init(title: String, count: Int? = nil, @ViewBuilder content: () -> Content) {
        self.init(title: title, count: count, trailing: { EmptyView() }, content: content)
    }
}

/// One choice in a `GlassSwitchBar`.
struct GlassSwitchOption<Value: Hashable & Sendable>: Identifiable {
    let value: Value
    let label: String
    var id: Value { value }
}

/// A segmented switcher built from real Liquid Glass.
///
/// Only the selection lens is glass. The recessed track is a flat wash, so the
/// material never samples a second glass layer. One stable effect identity
/// carries the lens between segments, including segments of different widths.
struct GlassSwitchBar<Value: Hashable & Sendable>: View {
    let title: String
    @Binding var selection: Value
    let options: [GlassSwitchOption<Value>]
    var expands = false
    @Environment(\.accessibilityReduceTransparency) private var opaque
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorSchemeContrast) private var contrast
    @Environment(\.isEnabled) private var enabled
    @Namespace private var namespace

    var body: some View {
        GlassEffectContainer(spacing: 8) {
            HStack(spacing: 2) {
                ForEach(options) { option in
                    Button {
                        withAnimation(reduceMotion ? nil : .smooth(duration: 0.26)) {
                            selection = option.value
                        }
                    } label: {
                        Text(option.label)
                            .font(Typo.sn(12, .medium))
                            .foregroundStyle(selection == option.value ? Linear.ink : Linear.silver)
                            .lineLimit(1)
                            .padding(.horizontal, 10)
                            .frame(maxWidth: expands ? .infinity : nil, minHeight: 28)
                            .modifier(SwitchLens(selected: selection == option.value,
                                                 opaque: opaque || contrast == .increased,
                                                 namespace: namespace))
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selection == option.value ? .isSelected : [])
                    .accessibilityIdentifier(title + "." + option.label)
                }
            }
            .padding(3)
            .fixedSize(horizontal: !expands, vertical: true)
            .background(opaque ? Linear.panel : .black.opacity(0.16), in: Capsule())
            .overlay { Capsule().strokeBorder(.white.opacity(contrast == .increased ? 0.4 : 0.08)) }
        }
        .opacity(enabled ? 1 : 0.45)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(title)
        .accessibilityValue(options.first { $0.value == selection }?.label ?? "")
        .accessibilityAdjustableAction { direction in
            guard enabled, let index = options.firstIndex(where: { $0.value == selection }) else { return }
            let next = direction == .increment ? index + 1 : index - 1
            if options.indices.contains(next) { selection = options[next].value }
        }
    }
}

private struct SwitchLens: ViewModifier {
    let selected: Bool
    let opaque: Bool
    let namespace: Namespace.ID

    @ViewBuilder func body(content: Content) -> some View {
        if selected {
            if opaque {
                content.background(Linear.elevated, in: Capsule())
                    .overlay { Capsule().strokeBorder(Linear.silver.opacity(0.5)) }
            } else {
                content.glassEffect(.regular.tint(.white.opacity(0.12)), in: .capsule)
                    .glassEffectID("selection", in: namespace)
                    .glassEffectTransition(.matchedGeometry)
            }
        } else {
            content
        }
    }
}

extension GlassSwitchBar where Value == String {
    init(title: String, selection: Binding<String>, labels: [String], expands: Bool = false) {
        self.init(title: title, selection: selection,
                  options: labels.map { GlassSwitchOption(value: $0, label: $0) }, expands: expands)
    }
}

/// A field that sits in clear glass.
///
/// Fields are controls, so they may be glass inside a glass panel. Under
/// Reduce Transparency the field falls back to the solid elevated panel with a
/// hairline, like every other surface in btd.
struct GlassField<Content: View>: View {
    let label: String
    @ViewBuilder var content: Content
    @Environment(\.accessibilityReduceTransparency) private var opaque

    var body: some View {
        HStack(spacing: 12) {
            Text(label).font(Typo.sn(12, .medium)).foregroundStyle(Linear.silver)
            Spacer(minLength: 12)
            content
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .modifier(FieldGlass(opaque: opaque))
        }
        .padding(.horizontal, 16)
        .frame(minHeight: 44)
    }
}

private struct FieldGlass: ViewModifier {
    let opaque: Bool
    func body(content: Content) -> some View {
        if opaque {
            content.background(Linear.elevated, in: RoundedRectangle(cornerRadius: 9))
                .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(Color.white.opacity(0.12)))
        } else {
            content.glassEffect(.clear.tint(.black.opacity(0.22)), in: RoundedRectangle(cornerRadius: 9))
        }
    }
}

/// A row inside a glass panel.
///
/// Rows are structure, not surfaces: they stay flat and are separated by a
/// hairline, because glass never nests.
struct GlassRow<Content: View>: View {
    let label: String
    var detail: String?
    @ViewBuilder var content: Content

    var body: some View {
        HStack(spacing: 12) {
            Text(label).font(Typo.sn(13))
            if let detail { Text(detail).font(Typo.sn(11)).foregroundStyle(Linear.quiet) }
            Spacer(minLength: 16)
            content
        }
        .padding(.horizontal, 16)
        .frame(minHeight: 44)
    }
}

/// The hairline that separates rows inside a glass panel.
struct GlassHairline: View {
    var body: some View {
        Rectangle().fill(Color.white.opacity(0.09)).frame(height: 1).padding(.leading, 16)
    }
}

/// A quiet caption used under a control to explain what it does.
struct GlassNote: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        Text(text).font(Typo.sn(11)).foregroundStyle(Linear.silver)
            .fixedSize(horizontal: false, vertical: true)
    }
}

// Wraps children onto as many rows as they need.
nonisolated struct FlowLayout: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 240
        var x: CGFloat = 0, y: CGFloat = 0, row: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > 0, x + size.width > width { x = 0; y += row + spacing; row = 0 }
            x += size.width + spacing
            row = max(row, size.height)
        }
        return CGSize(width: width, height: y + row)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var x = bounds.minX, y = bounds.minY, row: CGFloat = 0
        for view in subviews {
            let size = view.sizeThatFits(.unspecified)
            if x > bounds.minX, x + size.width > bounds.maxX { x = bounds.minX; y += row + spacing; row = 0 }
            view.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
            x += size.width + spacing
            row = max(row, size.height)
        }
    }
}
