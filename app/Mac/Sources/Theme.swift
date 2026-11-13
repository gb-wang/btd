import SwiftUI
import BtdKit
import BtdUI
import CoreText

/// Earlier Linear Dark tokens, pending conversion to the Geist tokens in docs/DESIGN.md.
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

/// Dense content tokens (docs/interfere/DESIGN.md, dark theme). btd's meaning colours stay.
enum Interfere {
    static let shell = Color.black
    static let container = Color(hex: 0x111111)
    static let primary = Color.white.opacity(0.93)
    static let secondary = Color.white.opacity(0.686)
    static let tertiary = Color.white.opacity(0.392)
    static let border = Color.white.opacity(0.071)
    static let component = Color.white.opacity(0.071)
    static let hover = Color.white.opacity(0.106)
    static let groupWash = Color.white.opacity(0.024)
    static let activeEdge = Color(hex: 0x484848)
    static let danger = Color(hex: 0xE54D2E)
    static func ui(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { .system(size: size, weight: weight) }
}

typealias Priority = TaskColors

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

// The exact same task controls render on Mac and iPhone.
typealias StageRing = TaskStageRing
typealias ImportanceBars = TaskImportanceBars

extension Color {
    init(hex: UInt32) { self.init(red: Double((hex >> 16) & 255)/255, green: Double((hex >> 8) & 255)/255, blue: Double(hex & 255)/255) }
}
