import SwiftUI
import BtdKit

// Category order and colors match the shared screen time vocabulary.
enum ScreenPalette {
    static let order = ["code", "writing", "design", "research", "communication", "browsing", "leisure", "other"]
    static func keys(_ counts: [String: Double]) -> [String] {
        order.filter { (counts[$0] ?? 0) > 0 } + counts.keys.filter { !order.contains($0) && (counts[$0] ?? 0) > 0 }.sorted()
    }
    static func label(_ key: String) -> String {
        switch key {
        case "code": "Code"
        case "writing": "Writing & docs"
        case "design": "Design & media"
        case "research": "Reading & research"
        case "communication": "Communication & planning"
        case "browsing": "Browsing"
        case "leisure": "Social & entertainment"
        default: key.capitalized
        }
    }
    static func color(_ key: String) -> Color {
        switch key {
        case "code": Color(hex: 0x3987E5)
        case "writing": Color(hex: 0xD65D24)
        case "design": Color(hex: 0x33B6B0)
        case "research": Color(hex: 0xC98500)
        case "communication": Color(hex: 0xD55181)
        case "browsing": Color(hex: 0x1F9A3F)
        case "leisure": Color(hex: 0x9085E9)
        default: Color(hex: 0x928875)
        }
    }
    static func duration(_ seconds: Double) -> String {
        let value = max(0, Int(seconds))
        if value < 60 { return value == 0 ? "0m" : "\(value)s" }
        if value < 3600 { return "\(value / 60)m" }
        return "\(value / 3600)h \(value % 3600 / 60)m"
    }
    static func clock(_ seconds: Double, zone: String? = nil) -> String {
        let format = DateFormatter()
        format.timeStyle = .short
        if let zone { format.timeZone = TimeZone(identifier: zone) }
        return format.string(from: Date(timeIntervalSince1970: seconds))
    }
}

struct ScreenCategoryLine: View {
    let category: String
    let seconds: Double
    var body: some View {
        HStack(spacing: 7) {
            RoundedRectangle(cornerRadius: 2).fill(ScreenPalette.color(category)).frame(width: 9, height: 9)
            Text(ScreenPalette.label(category))
            Spacer(minLength: 12)
            Text(ScreenPalette.duration(seconds)).monospacedDigit().foregroundStyle(Linear.silver)
        }.font(Typo.sn(12))
    }
}

struct ScreenBreakdownView: View {
    let title: String
    let summary: ScreenSummary?
    var showsApps = true
    var width: CGFloat = 300
    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack { Text(title).font(Typo.sn(13, .semibold)); Spacer(); Text(ScreenPalette.duration(summary?.total ?? 0)).monospacedDigit() }
            ForEach(ScreenPalette.keys(summary?.categories ?? [:]), id: \.self) { key in
                ScreenCategoryLine(category: key, seconds: summary?.categories[key] ?? 0)
            }
            if showsApps, let summary, !summary.apps.isEmpty {
                Divider()
                Text("Apps in this interval").font(Typo.sn(11)).foregroundStyle(Linear.silver)
                ForEach(Array(summary.apps.prefix(5))) { app in
                    HStack { Text(app.label).lineLimit(1); Spacer(); Text(ScreenPalette.duration(app.seconds)).monospacedDigit() }.font(Typo.sn(12))
                }
            }
            if summary?.total == 0 { Text("No recorded activity").foregroundStyle(Linear.silver) }
        }
        .padding(14).frame(width: width)
        .foregroundStyle(Linear.ink)
        .background(Linear.elevated, in: RoundedRectangle(cornerRadius: 12))
        .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(.white.opacity(0.16)) }
        .shadow(color: .black.opacity(0.25), radius: 12, y: 6)
        .accessibilityIdentifier("screen.breakdown")
    }
}

/// Eight figures fit one row on a broad window and four per row on a narrow
/// one. Measure each row so longer labels and accessibility text cannot clip.
struct ScreenMetricsLayout: Layout {
    private func dimensions(_ width: CGFloat, _ subviews: Subviews) -> (Int, CGFloat, CGFloat) {
        let columns = min(subviews.count, width >= 1000 ? 8 : 4)
        let cell = max(1, (width - CGFloat(max(0, columns - 1)) * 10) / CGFloat(max(1, columns)))
        let height = subviews.map { $0.sizeThatFits(ProposedViewSize(width: cell, height: nil)).height }.max() ?? 0
        return (max(1, columns), cell, height)
    }
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 1000
        let (columns, _, height) = dimensions(width, subviews)
        let rows = Int(ceil(Double(subviews.count) / Double(columns)))
        return CGSize(width: width, height: CGFloat(rows) * height + CGFloat(max(0, rows - 1)) * 10)
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let (columns, cell, height) = dimensions(bounds.width, subviews)
        for (index, view) in subviews.enumerated() {
            view.place(at: CGPoint(x: bounds.minX + CGFloat(index % columns) * (cell + 10), y: bounds.minY + CGFloat(index / columns) * (height + 10)),
                       proposal: ProposedViewSize(width: cell, height: height))
        }
    }
}
