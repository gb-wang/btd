import SwiftUI
import BtdKit
import BtdUI

/// The day report sheet: score, the day's shape, periods, notes and badges.
/// Everything comes from `ScreenDayReport`, computed on this Mac.
struct ScreenDayReportView: View {
    @State var response: ScreenReportResponse
    let title: String
    /// Asks the server to write the prose again; nil when AI reports are off.
    var rewrite: (() async throws -> ScreenReportResponse?)?
    @Environment(\.dismiss) private var dismiss
    @State private var writing = false
    @State private var rewriteError: String?
    private var report: ScreenDayReport { response.report }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Day report · \(title)").font(Typo.sn(15, .semibold))
                Spacer()
                if let rewrite, !report.isEmpty {
                    Button(writing ? "Writing…" : "Rewrite") {
                        writing = true
                        Task {
                            do { if let next = try await rewrite() { response = next }; rewriteError = nil }
                            catch { rewriteError = error.localizedDescription }
                            writing = false
                        }
                    }.disabled(writing).accessibilityIdentifier("screen.report.rewrite")
                }
                Button { dismiss() } label: { Image(systemName: "xmark") }.buttonStyle(.plain).keyboardShortcut(.cancelAction)
                    .accessibilityLabel("Close report")
            }.padding(.horizontal, 24).frame(height: 54)
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    if let note = rewriteError ?? notice {
                        Text(note).font(Typo.sn(12)).foregroundStyle(.orange).padding(10).frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color.orange.opacity(0.12), in: RoundedRectangle(cornerRadius: 8))
                    }
                    hero
                    if !report.isEmpty {
                        DayReportSky(report: report, labelFont: Typo.sn(12)).frame(height: 300).modifier(Surface())
                        figures
                        projectTime
                        periods
                        notes
                    }
                    badges
                    Divider().overlay(Linear.hairline)
                    Text(footer).font(Typo.sn(11)).foregroundStyle(Linear.quiet)
                }.padding(.horizontal, 24).padding(.bottom, 24)
            }
        }
        .frame(minWidth: 760, idealWidth: 1040, minHeight: 620, idealHeight: 860)
        .background(Linear.panel).preferredColorScheme(.dark)
        .accessibilityIdentifier("screen.report")
    }

    /// Where the day's time went by project, when the server has projects.
    @ViewBuilder private var projectTime: some View {
        if let projects = response.projects, !projects.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                Text("Projects").font(Typo.sn(13, .semibold))
                ForEach(projects, id: \.project) { project in
                    VStack(alignment: .leading, spacing: 4) {
                        HStack { Text("#" + project.project).font(Typo.sn(13, .medium)); Spacer(); Text(ScreenPalette.duration(Double(project.minutes * 60))).monospacedDigit() }
                        ForEach(project.tasks, id: \.title) { task in
                            HStack { Text(task.title).lineLimit(1); Spacer(); Text(ScreenPalette.duration(Double(task.minutes * 60))).monospacedDigit() }
                                .font(Typo.sn(12)).foregroundStyle(Linear.silver).padding(.leading, 12)
                        }
                    }
                }
            }.padding(16).modifier(Surface())
        }
    }

    private var notice: String? {
        guard response.status == "failed" || response.status == "capped" || response.error != nil, response.status != "ready" else { return nil }
        return (response.error ?? "The AI report was not written") + ". Showing the computed report."
    }
    private var footer: String {
        guard let model = report.writtenBy else {
            return ScreenDayReport.author + (response.status == "pending" ? " The AI report is written after 4 am the next day." : "")
        }
        let when = report.writtenAt.flatMap { try? Date($0, strategy: .iso8601) }.map { " · " + $0.formatted(date: .abbreviated, time: .shortened) } ?? ""
        return "Written by \(model)\(when). Scores and badges are computed."
    }

    private var hero: some View {
        HStack(alignment: .top, spacing: 28) {
            DayScoreRing(score: report.score, numberFont: Typo.sn(44, .semibold), captionFont: Typo.sn(12)).frame(width: 150, height: 150)
            VStack(alignment: .leading, spacing: 10) {
                Text([report.persona.emoji, report.persona.title].filter { !$0.isEmpty }.joined(separator: " ")).font(Typo.sn(12))
                    .padding(.horizontal, 10).padding(.vertical, 4).background(Linear.elevated, in: Capsule())
                    .overlay(Capsule().strokeBorder(Linear.hairline))
                Text("\(report.emoji) \(report.headline)").font(Typo.sn(28, .semibold))
                Text(report.summary).font(Typo.sn(14)).foregroundStyle(Linear.silver).lineSpacing(5).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var figures: some View {
        let delta = report.usualDelta.map { ($0 >= 0 ? "+" : "−") + ScreenPalette.duration(abs($0)) }
        return ScreenMetricsLayout {
            figure(ScreenPalette.duration(report.total), "at the Mac")
            figure("\(Int((report.focusShare * 100).rounded()))%", "focused")
            figure(delta ?? "—", delta == nil ? "no usual yet" : "vs your usual")
            figure(ScreenPalette.duration(report.longestFocus), "longest focus")
            figure("\(report.tasksDone)", report.tasksDone == 1 ? "task done" : "tasks done")
        }
    }
    private func figure(_ value: String, _ label: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(value).font(Typo.sn(22, .semibold)).monospacedDigit()
            Text(label).font(Typo.sn(12)).foregroundStyle(Linear.silver)
        }.frame(maxWidth: .infinity, alignment: .leading).padding(16).modifier(Surface(radius: 12))
    }

    private var periods: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text("The day, period by period").font(Typo.sn(20, .semibold))
                Text("\(report.periods.count) \(report.periods.count == 1 ? "period" : "periods"), scored by focus").font(Typo.sn(12)).foregroundStyle(Linear.quiet)
            }
            ForEach(report.periods) { period in
                HStack(alignment: .top, spacing: 12) {
                    Text(period.emoji).font(.system(size: 24))
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 0) {
                            Text(period.title).font(Typo.sn(14, .semibold))
                            if period.best { Text(" · best of the day").font(Typo.sn(12)).foregroundStyle(Linear.violetText) }
                        }
                        Text("\(ScreenPalette.clock(period.start, zone: report.timeZone))–\(ScreenPalette.clock(period.end, zone: report.timeZone)) · \(ScreenPalette.duration(period.activeSeconds)) active")
                            .font(Typo.sn(12)).foregroundStyle(Linear.quiet)
                        Text(period.summary).font(Typo.sn(13)).foregroundStyle(Linear.silver).fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 16)
                    VStack(alignment: .trailing, spacing: 8) {
                        Text("\(period.score)").font(Typo.sn(22, .semibold)).monospacedDigit()
                        Capsule().fill(Linear.hairline).frame(width: 96, height: 4)
                            .overlay(alignment: .leading) { Capsule().fill(DayScoreRing.color(period.score)).frame(width: 96 * Double(period.score) / 100, height: 4) }
                    }
                }.padding(16).modifier(Surface(radius: 12))
            }
        }
    }

    private var notes: some View {
        HStack(alignment: .top, spacing: 24) {
            noteColumn("What went well", report.wentWell, accent: Linear.doing)
            noteColumn("For tomorrow", report.tomorrow, accent: Linear.indigo)
        }
    }
    private func noteColumn(_ title: String, _ items: [String], accent: Color) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(Typo.sn(20, .semibold))
            ForEach(items, id: \.self) { item in
                Text(item).font(Typo.sn(13)).fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading).padding(12)
                    .background(Linear.panel, in: RoundedRectangle(cornerRadius: 8))
                    .overlay(alignment: .leading) { Rectangle().fill(accent).frame(width: 3) }
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Linear.hairline))
            }
        }.frame(maxWidth: .infinity, alignment: .topLeading)
    }

    private var badges: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text("Badges earned").font(Typo.sn(20, .semibold))
                Text("\(report.badges.count) of \(report.badges.count + report.locked.count)").font(Typo.sn(12)).foregroundStyle(Linear.quiet)
            }
            if report.badges.isEmpty { Text("No badges on this day yet.").font(Typo.sn(13)).foregroundStyle(Linear.silver) }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 200, maximum: 260), alignment: .top)], alignment: .leading, spacing: 12) {
                ForEach(report.badges) { BadgeCard(badge: $0) }
            }
            if !report.locked.isEmpty {
                Text("Still to earn").font(Typo.sn(12, .medium)).foregroundStyle(Linear.quiet).padding(.top, 6)
                FlowLayout {
                    ForEach(report.locked) { badge in
                        HStack(spacing: 6) {
                            Text(badge.emoji).grayscale(1).opacity(0.6)
                            Text(badge.title).foregroundStyle(Linear.silver)
                        }.font(Typo.sn(12)).padding(.horizontal, 10).padding(.vertical, 6)
                            .background(Linear.wash, in: Capsule()).overlay(Capsule().strokeBorder(Linear.hairline))
                            .help(badge.rule)
                    }
                }
            }
        }.accessibilityIdentifier("screen.report.badges")
    }
}

private struct BadgeCard: View {
    let badge: ScreenDayReport.Badge
    var body: some View {
        VStack(spacing: 8) {
            Text(badge.emoji).font(.system(size: 38))
            Text(badge.title).font(Typo.sn(14, .semibold))
            Text(badge.detail).font(Typo.sn(12)).foregroundStyle(Linear.silver).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, minHeight: 148).padding(16)
        .background(Linear.panel, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Linear.hairline))
        .accessibilityElement(children: .combine)
    }
}
