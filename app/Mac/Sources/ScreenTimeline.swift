import SwiftUI
import BtdKit

struct ScreenTimeline: View {
    let day: ScreenDay
    let category: String?
    @State private var zoom = 1.0
    @State private var selected: Double?
    @State private var hoveredSpan: ScreenSpan?
    private var first: Double { floor((day.spans.map(\.start).min() ?? day.dayStart ?? 0) / 3600) * 3600 }
    private var last: Double { max(first + 3600, ceil((day.spans.map(\.end).max() ?? first + 3600) / 3600) * 3600) }
    private var scale: Double { 90 * zoom / 3600 }
    private var height: Double { (last - first) * scale }

    var body: some View {
        let first = self.first, last = self.last, scale = self.scale
        let height = (last - first) * scale
        return FloatingPanel(title: "Timeline", count: day.blocks.count, trailing: {
            HStack(spacing: 8) {
                Button { zoom = max(0.5, zoom - 0.5) } label: { Image(systemName: "minus") }.disabled(zoom <= 0.5).help("Zoom out")
                Button { zoom = min(3, zoom + 0.5) } label: { Image(systemName: "plus") }.disabled(zoom >= 3).help("Zoom in")
            }.buttonStyle(.plain)
        }) {
            if day.spans.isEmpty {
                ContentUnavailableView("No recorded activity", systemImage: "clock", description: Text("The timeline will appear as activity is recorded.")).frame(height: 330)
            } else {
                ScrollViewReader { _ in
                    ScrollView(.vertical) {
                        ZStack(alignment: .topLeading) {
                            ForEach(Array(stride(from: first, through: last, by: 3600)), id: \.self) { hour in
                                HStack(alignment: .top, spacing: 8) {
                                    Text(ScreenPalette.clock(hour, zone: day.timeZone)).font(Typo.sn(11)).foregroundStyle(Linear.silver).frame(width: 65, alignment: .trailing)
                                    Rectangle().fill(.white.opacity(0.09)).frame(height: 1)
                                }.offset(y: (hour - first) * scale)
                            }
                            Canvas { context, _ in
                                for span in day.spans {
                                    let key = ScreenClassifier.category(span)
                                    let rect = CGRect(x: 0, y: (span.start - first) * scale, width: 9, height: max(1, (span.end - span.start) * scale))
                                    context.fill(Path(rect), with: .color(ScreenPalette.color(key).opacity(category == nil || category == key ? 1 : 0.15)))
                                }
                            }.frame(width: 9, height: height).offset(x: 74)
                                .onContinuousHover { phase in
                                    switch phase {
                                    case .active(let point):
                                        let instant = first + point.y / scale
                                        hoveredSpan = day.spans.first { $0.start <= instant && $0.end > instant }
                                    case .ended: hoveredSpan = nil
                                    }
                                }
                                .help(hoveredSpan.map { "\($0.appName) · \($0.title ?? $0.domain ?? "") · \(ScreenPalette.duration($0.end - $0.start))" } ?? "Recorded activity")
                                .accessibilityLabel("Recorded activity timeline. Select a block for details.")
                            ForEach(day.blocks) { block in
                                let blockHeight = max(4, (block.end - block.start) * scale)
                                Button { selected = block.id } label: {
                                    HStack(alignment: .top, spacing: 8) {
                                        Rectangle().fill(ScreenPalette.color(block.category)).frame(width: 3)
                                        if blockHeight >= 26 {
                                            VStack(alignment: .leading, spacing: 4) {
                                                HStack { Text(ScreenPalette.clock(block.start, zone: day.timeZone)); Spacer(); Text(ScreenPalette.duration(block.activeSeconds)) }.font(Typo.sn(11)).foregroundStyle(Linear.silver)
                                                if blockHeight >= 48 { Text(block.summary).font(Typo.sn(12)).lineLimit(max(1, Int(blockHeight / 18) - 2)).frame(maxWidth: .infinity, alignment: .leading) }
                                            }.padding(.vertical, 6).padding(.trailing, 8)
                                        }
                                        Spacer(minLength: 0)
                                    }
                                    .frame(height: blockHeight, alignment: .top).clipped()
                                    .background(ScreenPalette.color(block.category).opacity(selected == block.id ? 0.22 : 0.1), in: RoundedRectangle(cornerRadius: 6))
                                    .overlay { RoundedRectangle(cornerRadius: 6).strokeBorder(ScreenPalette.color(block.category).opacity(0.6)) }
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain).id(block.id)
                                .opacity(category == nil || category == block.category ? 1 : 0.35)
                                .help("\(ScreenPalette.clock(block.start, zone: day.timeZone)) · \(block.summary) · \(ScreenPalette.duration(block.activeSeconds))")
                                .accessibilityLabel("Inspect \(block.summary)")
                                .padding(.leading, 92)
                                .offset(y: (block.start - first) * scale)
                            }
                        }
                        .frame(minHeight: height + 24, alignment: .topLeading)
                        .padding(.trailing, 12).padding(.top, 12).padding(.bottom, 12)
                    }.defaultScrollAnchor(.bottom).frame(height: 440)
                }
                HStack { Image(systemName: "cursorarrow"); Text("Select a block for apps, windows and websites.") }.font(Typo.sn(11)).foregroundStyle(Linear.silver).padding(12)
            }
        }
        .sheet(isPresented: Binding(get: { selected != nil }, set: { if !$0 { selected = nil } })) {
            if let block = day.blocks.first(where: { $0.id == selected }) {
                ScreenIntervalSheet(day: day, block: block)
            }
        }
        .onChange(of: day.date) { _, _ in selected = nil }
    }
}

private struct ScreenIntervalSheet: View {
    let day: ScreenDay
    let block: ScreenBlock
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        let summary = day.breakdown(from: block.start, to: block.end)
        VStack(alignment: .leading, spacing: 16) {
            HStack { Text("Activity details").font(Typo.sn(18, .semibold)); Spacer(); Button("Done") { dismiss() }.keyboardShortcut(.cancelAction) }
            Text("\(ScreenPalette.clock(block.start, zone: day.timeZone)) to \(ScreenPalette.clock(block.end, zone: day.timeZone)) · \(ScreenPalette.duration(summary?.total ?? 0)) recorded").foregroundStyle(Linear.silver)
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    ScreenBreakdownView(title: "Categories", summary: summary)
                    detail("Windows", items: summary?.windows ?? [])
                    detail("Websites", items: summary?.domains ?? [])
                }.frame(maxWidth: .infinity, alignment: .leading)
            }
        }.padding(24).frame(width: 620, height: 560)
    }
    private func detail(_ title: String, items: [ScreenTotal]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(Typo.sn(13, .semibold))
            if items.isEmpty { Text("No \(title.lowercased()) recorded in this interval.").foregroundStyle(Linear.silver) }
            ForEach(items) { item in HStack(alignment: .top) { Text(item.label).textSelection(.enabled); Spacer(); Text(ScreenPalette.duration(item.seconds)).monospacedDigit() } }
        }
    }
}
