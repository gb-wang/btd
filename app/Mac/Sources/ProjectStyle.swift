import SwiftUI
import BtdKit

/// Provenance styling for project attribution (docs/PROJECTS.md, Mac presentation):
/// solid for timer or manual, a lighter tint for a rule, hatched for unassigned,
/// a dashed outline for idle time that is not counted.
extension Color {
    /// "#RRGGBB" project colors; anything else falls back to a quiet gray.
    init(projectHex value: String) {
        let digits = value.hasPrefix("#") ? String(value.dropFirst()) : value
        self.init(hex: digits.count == 6 ? UInt32(digits, radix: 16) ?? 0x62666D : 0x62666D)
    }
}

enum ProjectPalette {
    static let colors = ["#4F6BED", "#E0803A", "#2E9E6B", "#B4529E", "#C9A227", "#3A9BB8", "#D0564B", "#7A6FD0"]
}

struct Hatch: View {
    var color: Color = Linear.faint
    var body: some View {
        Canvas { context, size in
            var path = Path()
            var x = -size.height
            while x < size.width {
                path.move(to: CGPoint(x: x, y: size.height))
                path.addLine(to: CGPoint(x: x + size.height, y: 0))
                x += 6
            }
            context.stroke(path, with: .color(color), lineWidth: 1)
        }
    }
}

struct ProjectFill: View {
    let color: Color
    let source: AttributedPiece.Source
    var counted = true
    var radius: CGFloat = 5
    var body: some View {
        let shape = RoundedRectangle(cornerRadius: radius)
        if !counted {
            shape.strokeBorder(Linear.faint, style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
        } else {
            switch source {
            case .manual, .timer: shape.fill(color.opacity(0.5)).overlay(shape.strokeBorder(color))
            case .rule: shape.fill(color.opacity(0.18)).overlay(shape.strokeBorder(color.opacity(0.55)))
            case .none: Hatch(color: Linear.faint.opacity(0.7)).background(Color.white.opacity(0.03)).clipShape(shape).overlay(shape.strokeBorder(.white.opacity(0.12)))
            }
        }
    }
}

struct ProjectSwatch: View {
    let color: Color
    var hatched = false
    var body: some View {
        RoundedRectangle(cornerRadius: 2).fill(hatched ? Color.white.opacity(0.04) : color)
            .overlay { if hatched { Hatch(color: color).clipShape(RoundedRectangle(cornerRadius: 2)) } }
            .frame(width: 10, height: 10)
    }
}

/// A lane block on the two-lane timeline.
struct ProjectBlock: View {
    let color: Color
    let source: AttributedPiece.Source
    let title: String
    let detail: String
    let duration: String
    let height: Double
    var counted = true
    var flagged = false
    var idle = false
    var dimmed = false
    var body: some View {
        ZStack(alignment: .topLeading) {
            ProjectFill(color: color, source: source, counted: counted)
            if height >= 20 {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 4) {
                        Text(title).font(Typo.sn(11, .semibold)).lineLimit(1)
                        if idle { Image(systemName: "zzz").font(.system(size: 9)).foregroundStyle(Linear.quiet) }
                        if flagged { Image(systemName: "exclamationmark.triangle.fill").font(.system(size: 9)).foregroundStyle(.orange) }
                        Spacer(minLength: 4)
                        Text(duration).font(Typo.sn(10)).foregroundStyle(Linear.silver).monospacedDigit()
                    }
                    if height >= 38 && !detail.isEmpty {
                        Text(detail).font(Typo.sn(10)).foregroundStyle(Linear.silver).lineLimit(max(1, Int(height / 15) - 1))
                    }
                }.padding(.horizontal, 6).padding(.vertical, 4)
            }
        }
        .foregroundStyle(counted ? Linear.ink : Linear.quiet)
        .frame(height: height, alignment: .top).clipShape(RoundedRectangle(cornerRadius: 5))
        .opacity(dimmed ? 0.25 : 1)
    }
}
