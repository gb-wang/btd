import SwiftUI
import Charts
import BtdKit
import BtdUI

struct MobileScreenTime: View {
    @Bindable var client: MobileClient
    @State private var reader: ScreenTimeReader
    @State private var date = Date.now
    @State private var range = 1
    @State private var ranking = "Apps"
    @State private var showingReport = false
    init(client: MobileClient) {
        self.client = client
        _reader = State(initialValue: ScreenTimeReader(directory: client.accountDirectory))
    }
    private var summary: ScreenSummary? { range == 1 ? reader.day?.summary : ScreenSummary.merge(reader.overview?.days.map(\.summary) ?? []) }
    var body: some View {
        List {
            Section {
                DatePicker("Through", selection: $date, displayedComponents: .date)
                Picker("Range", selection: $range) { Text("Day").tag(1); Text("Week").tag(7); Text("Month").tag(30) }.pickerStyle(.segmented)
                LabeledContent("On the Mac", value: ScreenStyle.duration(summary?.total ?? 0)).font(.title3)
                Text("Recorded on your Mac. This iPhone displays its synced activity.").font(.caption).foregroundStyle(.secondary)
                if reader.loading { ProgressView() }
                if let error = reader.error { Text(error).font(.caption).foregroundStyle(.secondary) }
                if range == 1 { Button("Open day report") { showingReport = true }.accessibilityIdentifier("screen.openReport") }
            }
            if let summary, summary.total > 0 {
                Section("Categories") {
                    ForEach(ScreenStyle.keys(summary.categories), id: \.self) { key in
                        HStack { Circle().fill(ScreenStyle.color(key)).frame(width: 8, height: 8); Text(ScreenStyle.label(key)); Spacer(); Text(ScreenStyle.duration(summary.categories[key] ?? 0)).foregroundStyle(.secondary) }
                    }
                }
                Section(range == 1 ? "By hour" : "Recent days") {
                    chart(summary).frame(height: 210)
                }
                Section {
                    Picker("Rankings", selection: $ranking) { ForEach(["Apps", "Windows", "Sites"], id: \.self) { Text($0) } }.pickerStyle(.segmented)
                    let items = ranking == "Windows" ? summary.windows ?? [] : ranking == "Sites" ? summary.domains : summary.apps
                    if items.isEmpty { Text("No \(ranking.lowercased()) recorded").foregroundStyle(.secondary) }
                    ForEach(items) { item in
                        HStack(alignment: .top) { Text(item.label); Spacer(); Text(ScreenStyle.duration(item.seconds)).foregroundStyle(.secondary).monospacedDigit() }
                    }
                } header: { Text(ranking) }
                if let day = reader.day, range == 1 {
                    Section("Timeline") {
                        ForEach(day.blocks) { block in
                            DisclosureGroup {
                                let detail = day.breakdown(from: block.start, to: block.end)
                                ForEach(detail?.windows ?? []) { item in HStack { Text(item.label); Spacer(); Text(ScreenStyle.duration(item.seconds)).foregroundStyle(.secondary) } }
                                ForEach(detail?.domains ?? []) { item in HStack { Text(item.label); Spacer(); Text(ScreenStyle.duration(item.seconds)).foregroundStyle(.secondary) } }
                            } label: {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text("\(ScreenStyle.clock(block.start, zone: day.timeZone)) · \(ScreenStyle.duration(block.activeSeconds))").font(.caption).foregroundStyle(.secondary)
                                    Text(block.summary).font(.subheadline)
                                }
                            }
                        }
                    }
                    Section("Insights") { ForEach(day.insights) { insight in VStack(alignment: .leading, spacing: 4) { Text(insight.title); Text(insight.detail).font(.caption).foregroundStyle(.secondary) } } }
                }
            } else if !reader.loading {
                ContentUnavailableView("No Mac activity yet", systemImage: "chart.bar.xaxis", description: Text("Record activity in btd on your Mac, then sync."))
            }
        }.task(id: "\(DayKey.string(for: date))|\(range)|\(client.session?.key ?? "demo")") { await load() }
            .sheet(isPresented: $showingReport) { MobileDayReport(client: client, date: date, day: reader.day) }
            .refreshable { await load() }
    }
    @ViewBuilder private func chart(_ summary: ScreenSummary) -> some View {
        if range == 1 {
            Chart {
                ForEach(Array(summary.hourly.indices), id: \.self) { hour in
                    ForEach(ScreenStyle.keys(summary.hourly[hour]), id: \.self) { category in
                        BarMark(x: .value("Hour", hour), y: .value("Minutes", (summary.hourly[hour][category] ?? 0)/60)).foregroundStyle(ScreenStyle.color(category))
                    }
                }
            }.chartXAxis { AxisMarks(values: [0,6,12,18,23]) }
        } else {
            Chart(reader.overview?.days ?? []) { day in
                ForEach(ScreenStyle.keys(day.summary.categories), id: \.self) { category in
                    BarMark(x: .value("Date", day.date), y: .value("Minutes", (day.summary.categories[category] ?? 0)/60)).foregroundStyle(ScreenStyle.color(category))
                }
            }.chartXAxis(.hidden)
        }
    }
    private func load() async {
        if client.demo {
            let days = (0..<range).compactMap { offset -> ScreenOverview.Day? in
                guard let value = Calendar.current.date(byAdding: .day, value: -offset, to: date), let summary = IOSPreview.screenDay(value).summary else { return nil }
                return .init(date: DayKey.string(for: value), summary: summary)
            }.reversed()
            reader.preview(day: IOSPreview.screenDay(date), overview: ScreenOverview(days: Array(days)))
        } else { await reader.load(api: client.api, date: date, days: range) }
    }
}
