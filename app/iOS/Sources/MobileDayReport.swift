import SwiftUI
import BtdKit
import BtdUI

/// The day report on iPhone: the server's report, or the same report computed
/// from the synced day when the server cannot be reached.
struct MobileDayReport: View {
    @Bindable var client: TaskClient
    let date: Date
    let day: ScreenDay?
    @Environment(\.dismiss) private var dismiss
    @State private var response: ScreenReportResponse?
    @State private var writing = false
    @State private var message: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                if let response { content(response).padding() }
                else { ProgressView().padding(40) }
            }
            .navigationTitle(date.formatted(.dateTime.weekday(.wide).month(.abbreviated).day()))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                if let response, response.status != "off", !response.report.isEmpty, let api = client.api {
                    ToolbarItem(placement: .primaryAction) {
                        Button(writing ? "Writing…" : "Rewrite") {
                            writing = true
                            Task {
                                do { self.response = try await api.rewriteScreenTimeReport(DayKey.string(for: date)); message = nil }
                                catch { message = error.localizedDescription }
                                writing = false
                            }
                        }.disabled(writing)
                    }
                }
            }
            .task { await load() }
        }
    }

    private func load() async {
        if let api = client.api, !client.demo, let value = try? await api.screenTimeReport(DayKey.string(for: date)) { response = value; return }
        let done = client.tasks.filter { $0.deletedAt == nil && $0.stage == .done && $0.finishedAt.map { Calendar.current.isDate($0, inSameDayAs: date) } == true }.count
        let local = day.map { ScreenDayReport(day: $0, tasksDone: done) }
        if let local { response = ScreenReportResponse(report: local, status: "off", error: client.api == nil ? nil : "Offline: computed on this iPhone") }
        else { message = "No recorded activity on this day." }
    }

    @ViewBuilder private func content(_ response: ScreenReportResponse) -> some View {
        let report = response.report
        VStack(alignment: .leading, spacing: 22) {
            if let note = message ?? (response.status == "ready" ? nil : response.error.map { $0 + ". Showing the computed report." }) {
                Text(note).font(.footnote).foregroundStyle(.orange)
            }
            HStack(alignment: .top, spacing: 16) {
                DayScoreRing(score: report.score, numberFont: .system(size: 30, weight: .semibold)).frame(width: 96, height: 96)
                VStack(alignment: .leading, spacing: 6) {
                    let persona = [report.persona.emoji, report.persona.title].filter { !$0.isEmpty }.joined(separator: " ")
                    if !persona.isEmpty { Text(persona).font(.caption).padding(.horizontal, 8).padding(.vertical, 3).background(.quaternary, in: Capsule()) }
                    Text("\(report.emoji) \(report.headline)").font(.title3.weight(.semibold))
                }
            }
            Text(report.summary).font(.subheadline).foregroundStyle(.secondary)
            if !report.isEmpty {
                DayReportSky(report: report).frame(height: 220).clipShape(RoundedRectangle(cornerRadius: 12))
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 100))], spacing: 10) {
                    figure(ScreenStyle.duration(report.total), "at the Mac")
                    figure("\(Int((report.focusShare * 100).rounded()))%", "focused")
                    figure(report.usualDelta.map { ($0 >= 0 ? "+" : "−") + ScreenStyle.duration(abs($0)) } ?? "—", report.usualDelta == nil ? "no usual yet" : "vs your usual")
                    figure(ScreenStyle.duration(report.longestFocus), "longest focus")
                    figure("\(report.tasksDone)", report.tasksDone == 1 ? "task done" : "tasks done")
                }
                Text("Period by period").font(.headline)
                ForEach(report.periods) { period in
                    HStack(alignment: .top, spacing: 10) {
                        Text(period.emoji).font(.title2)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(period.title).font(.subheadline.weight(.semibold)) + Text(period.best ? " · best of the day" : "").font(.caption).foregroundStyle(.indigo)
                            Text("\(ScreenStyle.clock(period.start, zone: report.timeZone))–\(ScreenStyle.clock(period.end, zone: report.timeZone)) · \(ScreenStyle.duration(period.activeSeconds))").font(.caption).foregroundStyle(.secondary)
                            Text(period.summary).font(.footnote).foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 8)
                        Text("\(period.score)").font(.title3.weight(.semibold)).monospacedDigit().foregroundStyle(DayScoreRing.color(period.score))
                    }.padding(12).background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 12))
                }
                notes("What went well", report.wentWell, .green)
                notes("For tomorrow", report.tomorrow, .indigo)
            }
            Text("Badges earned").font(.headline)
            if report.badges.isEmpty { Text("No badges on this day yet.").font(.footnote).foregroundStyle(.secondary) }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 150))], spacing: 10) {
                ForEach(report.badges) { badge in
                    VStack(spacing: 6) {
                        Text(badge.emoji).font(.system(size: 32))
                        Text(badge.title).font(.subheadline.weight(.semibold))
                        Text(badge.detail).font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    }.frame(maxWidth: .infinity, minHeight: 120).padding(12)
                        .background(.quaternary.opacity(0.35), in: RoundedRectangle(cornerRadius: 12))
                }
            }
            if !report.locked.isEmpty {
                Text("Still to earn: " + report.locked.map { "\($0.emoji) \($0.title)" }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
            }
            Divider()
            Text(footer(response)).font(.caption2).foregroundStyle(.secondary)
        }
    }
    private func figure(_ value: String, _ label: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(value).font(.headline).monospacedDigit()
            Text(label).font(.caption).foregroundStyle(.secondary)
        }.frame(maxWidth: .infinity, alignment: .leading).padding(10).background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 10))
    }
    private func notes(_ title: String, _ items: [String], _ accent: Color) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.headline)
            ForEach(items, id: \.self) { item in
                Text(item).font(.footnote).frame(maxWidth: .infinity, alignment: .leading).padding(10)
                    .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 8))
                    .overlay(alignment: .leading) { Rectangle().fill(accent).frame(width: 3) }.clipShape(RoundedRectangle(cornerRadius: 8))
            }
        }
    }
    private func footer(_ response: ScreenReportResponse) -> String {
        guard let model = response.report.writtenBy else {
            return ScreenDayReport.author + (response.status == "pending" ? " The AI report is written after 4 am the next day." : "")
        }
        return "Written by \(model). Scores and badges are computed."
    }
}
