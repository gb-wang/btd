import SwiftUI
import BtdKit
import CoreText

/// Linear Dark tokens from docs/DESIGN.md.
enum Linear {
    static let canvas = Color(hex: 0x08090A)
    static let panel = Color(hex: 0x0F1011)
    static let elevated = Color(hex: 0x191A1B)
    static let wash = Color.white.opacity(0.02)
    static let rowActive = Color.white.opacity(0.05)
    static let hairline = Color.white.opacity(0.08)
    static let hairlineSoft = Color.white.opacity(0.05)
    static let ink = Color(hex: 0xF7F8F8)
    static let silver = Color(hex: 0xD0D6E0)
    static let quiet = Color(hex: 0x8A8F98)
    static let faint = Color(hex: 0x62666D)
    static let indigo = Color(hex: 0x5E6AD2)
    static let violetText = Color(hex: 0x7170FF)
    static let doing = Color(hex: 0x27A644)
}

/// The two priority families. Warm is automatic urgency, cool is chosen
/// importance; light mode deepens both.
enum Priority {
    static func urgency(_ level: Int, light: Bool = false) -> Color? {
        switch level {
        case 1: return light ? Color(hex: 0xA37C00) : Color(hex: 0xF2C94C)
        case 2: return light ? Color(hex: 0xC2570C) : Color(hex: 0xF2994A)
        case 3: return light ? Color(hex: 0xC62828) : Color(hex: 0xEB5757)
        default: return nil
        }
    }

    static func importance(_ level: Int, light: Bool = false) -> Color {
        switch level {
        case 1: return light ? Color(hex: 0x5B63C9) : Color(hex: 0x9AA1F5)
        case 2: return light ? Color(hex: 0x4B3FD6) : Color(hex: 0x7170FF)
        default: return light ? Color(hex: 0x8A2FC9) : Color(hex: 0xC084FC)
        }
    }
}

enum Typo {
    static func register() {
        for name in ["SNPro-Regular", "SNPro-Medium", "SNPro-Semibold"] {
            // Inside BkemoGlassLab.app the fonts sit in Contents/Resources;
            // under `swift run` they come from the package's resource bundle.
            let url = Bundle.main.url(forResource: name, withExtension: "ttf", subdirectory: "Fonts") ?? Bundle.main.url(forResource: name, withExtension: "ttf")
            if let url {
                CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
            }
        }
    }

    /// SN Pro at the Linear weights (510 renders Medium, 590 Semibold).
    static func sn(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font {
        let name: String
        switch weight {
        case .medium: name = "SNPro-Medium"
        case .semibold, .bold: name = "SNPro-Semibold"
        default: name = "SNPro-Regular"
        }
        return .custom(name, size: size)
    }
}

/// One ring per task: dashed backlog, empty to do, half-filled doing,
/// filled done.
struct StageRing: View {
    let stage: BtdStage
    var urgency = 0
    var size: CGFloat = 14
    var light = false
    var openInk: Color = Linear.quiet

    var body: some View {
        ZStack {
            switch stage {
            case .backlog:
                Circle().strokeBorder(openInk, style: StrokeStyle(lineWidth: 1.5, dash: [2, 2]))
            case .todo:
                Circle().strokeBorder(Priority.urgency(urgency, light: light) ?? openInk, lineWidth: 1.5)
            case .doing:
                Circle().strokeBorder(Linear.doing, lineWidth: 1.5)
                HalfDisc().fill(Linear.doing).padding(size * 0.2)
            case .done:
                Circle().fill(Linear.indigo)
                Image(systemName: "checkmark")
                    .font(.system(size: size * 0.55, weight: .bold))
                    .foregroundStyle(.white)
            }
        }
        .frame(width: size, height: size)
        // A stroked ring has no fill, so the hollow middle would swallow the click.
        // The full square stays hit-testable instead.
        .contentShape(Rectangle())
    }
}

nonisolated private struct HalfDisc: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        let c = CGPoint(x: rect.midX, y: rect.midY)
        path.move(to: c)
        path.addArc(center: c, radius: min(rect.width, rect.height) / 2,
                    startAngle: .degrees(-90), endAngle: .degrees(90), clockwise: false)
        path.closeSubpath()
        return path
    }
}

/// Three rising bars, `level` of them lit.
struct ImportanceBars: View {
    let level: Int
    var size: CGFloat = 14
    var light = false

    var body: some View {
        if level > 0 {
            let color = Priority.importance(level, light: light)
            HStack(alignment: .bottom, spacing: size * 0.125) {
                ForEach(1...3, id: \.self) { bar in
                    RoundedRectangle(cornerRadius: 1, style: .continuous)
                        .fill(color.opacity(bar <= level ? 1 : 0.22))
                        .frame(width: size * 0.19, height: size * [0.31, 0.53, 0.75][bar - 1])
                }
            }
            .frame(width: size, height: size, alignment: .bottom)
        }
    }
}


extension Color {
    init(hex: UInt32) { self.init(red: Double((hex >> 16) & 255)/255, green: Double((hex >> 8) & 255)/255, blue: Double(hex & 255)/255) }
}
