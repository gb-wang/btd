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

/// Panels float as regular glass with only a whisper of shade; `airy` is the
/// clearer glass for small pieces that sit straight on the gradient (the
/// sidebar timer and tag chips).
struct FloatingGlass: ViewModifier {
    @Environment(\.accessibilityReduceTransparency) private var opaque
    var radius: CGFloat = 20
    var airy = false
    @ViewBuilder func body(content: Content) -> some View {
        if opaque {
            content.background(Linear.elevated, in: RoundedRectangle(cornerRadius: radius))
                .overlay(RoundedRectangle(cornerRadius: radius).strokeBorder(Color.white.opacity(0.12)))
        } else {
            content.glassEffect(airy ? .clear.tint(.black.opacity(0.06)) : .regular.tint(.black.opacity(0.07)),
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
/// The track is clear glass and the selected segment is a tinted regular glass
/// pill. `glassEffectID` lets that pill morph from one segment to the next
/// instead of jumping. Glass cannot sample glass, so the switch lives inside
/// its own `GlassEffectContainer` and samples one shared region.
struct GlassSwitchBar<Value: Hashable & Sendable>: View {
    let title: String
    @Binding var selection: Value
    let options: [GlassSwitchOption<Value>]
    @Environment(\.accessibilityReduceTransparency) private var opaque
    @Namespace private var namespace

    var body: some View {
        GlassEffectContainer(spacing: 0) {
            ZStack {
                Color.clear
                    .glassEffect(.clear.tint(.black.opacity(0.10)), in: .capsule)
                HStack(spacing: 2) {
                    ForEach(options) { option in
                        Button {
                            withAnimation(.snappy(duration: 0.2)) { selection = option.value }
                        } label: {
                            Text(option.label)
                                .font(Typo.sn(12, .medium))
                                .foregroundStyle(selection == option.value ? Linear.ink : Linear.silver)
                                .padding(.horizontal, 12)
                                .frame(height: 24)
                                .contentShape(Capsule())
                                .glassEffect(selection == option.value ? .regular.tint(Linear.indigo.opacity(0.8)) : .identity, in: .capsule)
                                .glassEffectID(option.value, in: namespace)
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(selection == option.value ? .isSelected : [])
                    }
                }
                .padding(3)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(title)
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
