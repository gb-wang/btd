import SwiftUI
import Charts
import BtdKit

struct ScreenTimePage: View {
    @Bindable var model: AppModel
    @State private var date = Date.now
    @State private var range = 1
    @State private var list = "Apps"
    @State private var report = false
    var body: some View {
        if let screen = model.screenTime {
            VStack(alignment: .leading, spacing: 18) {
                HStack {
                    DatePicker("Day", selection: $date, displayedComponents: .date)
                    GlassSwitchBar(title: "Range", selection: $range, options: [
                        GlassSwitchOption(value: 1, label: "Day"),
                        GlassSwitchOption(value: 7, label: "Week"),
                        GlassSwitchOption(value: 30, label: "Month"),
                    ])
                    Spacer()
                    Button("Refresh") { screen.refreshPermissions(); Task { await screen.upload(); await screen.load(date: date, days: range) } }
                    Button("Insights") { report = true }
                }
                if let note = screen.permissionNote { Text(note).foregroundStyle(.orange) }
                if let error = screen.error { Text(error).foregroundStyle(Linear.silver) }
                if screen.loading { ProgressView() }
                if let day = screen.day {
                    let totals = range == 1 ? [day.summary].compactMap { $0 } : screen.overview?.days.map(\.summary) ?? []
                    let summary = ScreenSummary.merge(totals)
                    HStack {
                        metric("Recorded", duration(totals.reduce(0) { $0 + $1.total }))
                        metric("Apps", "\(summary?.apps.count ?? 0)")
                        metric("Switches", "\(summary?.switches ?? 0)")
                    }
                    FloatingPanel(title: "Categories") {
                        HStack { ForEach((summary?.categories ?? [:]).keys.sorted(), id: \.self) { key in VStack { Text(key.capitalized); Text(duration(summary?.categories[key] ?? 0)).foregroundStyle(Linear.silver) } } }.padding(16)
                    }
                    FloatingPanel(title: range == 1 ? "Hour by hour" : "Recent days") {
                        if range == 1 {
                            Chart(Array((summary?.hourly ?? []).enumerated()), id: \.offset) { hour in BarMark(x: .value("Hour", hour.offset), y: .value("Minutes", hour.element.values.reduce(0,+)/60)).foregroundStyle(Linear.indigo) }.frame(height: 180).padding(16)
                        } else {
                            Chart(screen.overview?.days ?? []) { item in BarMark(x: .value("Day", item.date), y: .value("Minutes", item.summary.total/60)).foregroundStyle(Linear.indigo) }.frame(height: 180).padding(16)
                        }
                    }
                    FloatingPanel(title: "Timeline", count: day.blocks.count) {
                        if day.blocks.isEmpty { Text("No time blocks for this day.").foregroundStyle(Linear.silver).padding(16) }
                        ForEach(day.blocks) { block in HStack { Text(Date(timeIntervalSince1970: block.start).formatted(date: .omitted, time: .shortened)); Text(block.summary).frame(maxWidth: .infinity, alignment: .leading); Text(duration(block.activeSeconds)) }.padding(12) }
                    }
                    FloatingPanel(title: list, trailing: { GlassSwitchBar(title: "List", selection: $list, labels: ["Apps", "Windows", "Sites"]) }) {
                        if list == "Windows" {
                            ForEach(summary?.windows?.map { ($0.label,$0.seconds) } ?? windowTotals(day), id: \.0) { item in HStack { Text(item.0).frame(maxWidth: .infinity, alignment: .leading); Text(duration(item.1)) }.padding(12) }
                        } else {
                            ForEach(list == "Apps" ? summary?.apps ?? [] : summary?.domains ?? []) { item in HStack { Text(item.label).frame(maxWidth: .infinity, alignment: .leading); Text(duration(item.seconds)) }.padding(12) }
                        }
                    }
                }
            }
            .task(id: "\(DayKey.string(for: date))-\(range)") { await screen.load(date: date, days: range) }
            .sheet(isPresented: $report) {
                VStack(alignment: .leading, spacing: 16) {
                    HStack { Text("Daily insights").font(.headline); Spacer(); Button("Done") { report = false } }
                    Text("Computed from recorded activity. AI reports are not configured.").foregroundStyle(Linear.silver)
                    ForEach(screen.day?.insights ?? []) { insight in VStack(alignment: .leading) { Text(insight.title); Text(insight.detail).foregroundStyle(Linear.silver) } }
                }.padding(24).frame(width: 650)
            }
        } else { Text("Sign in to view screen time.") }
    }
    private func metric(_ title: String, _ value: String) -> some View { VStack(alignment: .leading) { Text(title).foregroundStyle(Linear.silver); Text(value).font(Typo.sn(24,.medium)) }.frame(maxWidth: .infinity, alignment: .leading).padding(16).modifier(FloatingGlass()) }
    private func duration(_ seconds: Double) -> String { "\(Int(seconds)/3600)h \(Int(seconds)%3600/60)m" }
    private func windowTotals(_ day: ScreenDay) -> [(String,Double)] {
        var totals: [String: Double] = [:]
        for span in day.spans { totals[span.title ?? span.appName, default: 0] += max(0, span.end - span.start) }
        return totals.sorted { $0.value > $1.value }.map { ($0.key,$0.value) }
    }
}
