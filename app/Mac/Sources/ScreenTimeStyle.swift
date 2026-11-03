import SwiftUI
import BtdKit
import BtdUI

// Category order and colors match the shared screen time vocabulary.
typealias ScreenPalette = ScreenStyle

struct ScreenCategoryLine: View {
    let category: String
    let seconds: Double
    var body: some View {
        HStack(spacing: 8) {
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
        VStack(alignment: .leading, spacing: 8) {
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
        .padding(12).frame(width: width)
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
