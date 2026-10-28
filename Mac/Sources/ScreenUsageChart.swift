import SwiftUI
import Charts
import BtdKit

struct ScreenUsageBucket: Identifiable {
    let id: Int
    let label: String
    let categories: [String: Double]
    let summary: ScreenSummary?
    var total: Double { categories.values.reduce(0, +) }
}

struct ScreenUsageChart: View {
    let buckets: [ScreenUsageBucket]
    let day: ScreenDay?
    let category: String?
    let hourly: Bool
    @State private var hovered: Int?
    @State private var pinned: Int?
    @State private var inspecting = false
    private var selected: Int? { hovered ?? pinned }
    private var maximum: Double { max(hourly ? 60 : 1, (buckets.map { $0.total / 60 }.max() ?? 0) * 1.08) }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Minutes").foregroundStyle(Linear.silver)
                Spacer()
                Text("Hover to peek · Click for details").foregroundStyle(Linear.silver)
            }.font(Typo.sn(11))
            Chart {
                ForEach(buckets) { bucket in
                    ForEach(ScreenPalette.keys(bucket.categories), id: \.self) { key in
                        BarMark(x: .value("Time", Double(bucket.id)), y: .value("Minutes", (bucket.categories[key] ?? 0) / 60), width: .fixed(hourly ? 12 : 10))
                            .foregroundStyle(by: .value("Category", key))
                            .opacity((category == nil || category == key) && (selected == nil || selected == bucket.id) ? 1 : 0.22)
                            .cornerRadius(2)
                            .accessibilityLabel("\(bucket.label), \(ScreenPalette.label(key))")
                            .accessibilityValue(ScreenPalette.duration(bucket.categories[key] ?? 0))
                    }
                }
                if let selected {
                    RuleMark(x: .value("Selected", Double(selected))).foregroundStyle(.white.opacity(0.5)).lineStyle(StrokeStyle(lineWidth: 1, dash: [3, 3]))
                }
            }
            .chartXScale(domain: -0.5...(Double(max(0, buckets.count - 1)) + 0.5))
            .chartYScale(domain: 0...maximum)
            .chartForegroundStyleScale(domain: ScreenPalette.order, range: ScreenPalette.order.map { ScreenPalette.color($0) })
            .chartLegend(.hidden)
            .chartXAxis {
                AxisMarks(values: hourly ? [0, 6, 12, 18, 23] : buckets.filter { $0.id % max(1, buckets.count / 6) == 0 }.map(\.id)) { value in
                    AxisValueLabel {
                        if let index = value.as(Int.self), let bucket = buckets.first(where: { $0.id == index }) { Text(bucket.label).font(Typo.sn(11)) }
                    }
                }
            }
            .chartYAxis { AxisMarks(position: .leading) { _ in AxisGridLine().foregroundStyle(.white.opacity(0.1)); AxisValueLabel().font(Typo.sn(11)) } }
            .chartOverlay { proxy in
                GeometryReader { geometry in
                    Rectangle().fill(.clear).contentShape(Rectangle())
                        .onContinuousHover { phase in
                            switch phase {
                            case .active(let point): hovered = index(at: point, proxy: proxy, geometry: geometry)
                            case .ended: hovered = nil
                            }
                        }
                        .onTapGesture { point in
                            let next = index(at: point, proxy: proxy, geometry: geometry)
                            pinned = pinned == next ? nil : next
                            inspecting = pinned != nil
                        }
                    // Hover shows a compact card beside the bar, inside the plot,
                    // so it never spills over the rows below. Clicked details live inline.
                    if let hovered, let bucket = buckets.first(where: { $0.id == hovered }), let anchor = proxy.plotFrame,
                       let x = proxy.position(forX: Double(hovered)) {
                        let plot = geometry[anchor]
                        let bar = plot.minX + x
                        ScreenBreakdownView(title: bucket.label, summary: breakdown(bucket), showsApps: false, width: 220)
                            .allowsHitTesting(false)
                            .offset(x: bar > geometry.size.width / 2 ? max(0, bar - 232) : min(geometry.size.width - 220, bar + 12), y: plot.minY)
                    }
                }
            }
            .zIndex(1)
            .frame(height: 235)
            .accessibilityIdentifier(hourly ? "screen.hourlyChart" : "screen.dailyChart")
            HStack {
                Text("Colors match the categories above.").foregroundStyle(Linear.silver)
                Spacer()
                if pinned != nil { Button("Clear selection") { pinned = nil; inspecting = false }.buttonStyle(.plain) }
            }.font(Typo.sn(11)).frame(height: 18)
            // Keyboard users can inspect exactly the same data without hovering.
            DisclosureGroup("Inspect an interval", isExpanded: $inspecting) {
                Picker("Interval", selection: Binding(get: { pinned ?? 0 }, set: { pinned = $0 })) {
                    ForEach(buckets) { bucket in Text(bucket.label).tag(bucket.id) }
                }.accessibilityIdentifier("screen.interval")
                if let bucket = buckets.first(where: { $0.id == (pinned ?? 0) }) {
                    ScreenBreakdownView(title: bucket.label, summary: breakdown(bucket)).shadow(radius: 0)
                }
            }.font(Typo.sn(12))
        }.padding(16)
        .onChange(of: buckets.map(\.label)) { _, _ in hovered = nil; pinned = nil }
    }
    private func index(at point: CGPoint, proxy: ChartProxy, geometry: GeometryProxy) -> Int? {
        guard let anchor = proxy.plotFrame else { return nil }
        let plot = geometry[anchor]
        guard plot.contains(point), let value = proxy.value(atX: point.x - plot.minX, as: Double.self) else { return nil }
        let index = Int(value.rounded())
        return buckets.contains { $0.id == index } ? index : nil
    }
    private func breakdown(_ bucket: ScreenUsageBucket) -> ScreenSummary? {
        guard hourly, let day, let start = day.dayStart else { return bucket.summary }
        return day.breakdown(from: start + Double(bucket.id) * 3600,
                             to: min(day.dayEnd ?? start + 86400, start + Double(bucket.id + 1) * 3600))
    }
}
