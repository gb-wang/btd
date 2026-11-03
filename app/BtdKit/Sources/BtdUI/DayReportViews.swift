import SwiftUI
import BtdKit

// The score ring and the day landscape shared by the Mac and iPhone day reports.

public struct DayScoreRing: View {
    public init(score: Int, numberFont: Font = .system(size: 44, weight: .semibold), captionFont: Font = .caption) {
        self.score = score; self.numberFont = numberFont; self.captionFont = captionFont
    }
    let numberFont: Font
    let captionFont: Font
    let score: Int
    public static func color(_ score: Int) -> Color {
        score >= 70 ? Color(dayReportHex: 0x27A644) : score >= 45 ? Color(dayReportHex: 0xF2C94C) : Color(dayReportHex: 0xEB8A57)
    }
    public var body: some View {
        ZStack {
            Circle().stroke(Color.white.opacity(0.08), lineWidth: 12)
            Circle().trim(from: 0, to: Double(score) / 100).stroke(Self.color(score), style: StrokeStyle(lineWidth: 12, lineCap: .round))
                .rotationEffect(.degrees(-90))
            VStack(spacing: 2) {
                Text("\(score)").font(numberFont).monospacedDigit()
                Text("of 100").font(captionFont).foregroundStyle(.secondary)
            }
        }.accessibilityElement(children: .ignore).accessibilityLabel("Day score \(score) of 100")
    }
}

/// The day as a landscape: a sky that turns from day to night along the hours,
/// one hill per period, the sun at noon and the moon once the evening starts.
public struct DayReportSky: View {
    let report: ScreenDayReport
    let labelFont: Font
    public init(report: ScreenDayReport, labelFont: Font = .caption) { self.report = report; self.labelFont = labelFont }
    private var calendar: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = report.timeZone.flatMap(TimeZone.init(identifier:)) ?? .current
        return c
    }
    private func hour(_ time: Double) -> Double {
        let parts = calendar.dateComponents([.hour, .minute], from: Date(timeIntervalSince1970: time))
        return Double(parts.hour ?? 0) + Double(parts.minute ?? 0) / 60
    }
    private func sky(_ hour: Double) -> Color {
        switch hour {
        case 7..<17: Color(dayReportHex: 0x50708E)
        case 17..<18.5: Color(dayReportHex: 0x6C5F78)
        case 18.5..<20: Color(dayReportHex: 0x8A5B4F)
        case 20..<21.5: Color(dayReportHex: 0x3B2D4F)
        case 5..<7: Color(dayReportHex: 0x3D4F6B)
        default: Color(dayReportHex: 0x151A33)
        }
    }

    public var body: some View {
        let span = max(1, report.axisEnd - report.axisStart)
        let labels = stride(from: report.axisStart, through: report.axisEnd, by: 3600).filter { Int(hour($0).rounded()) % 4 == 0 }
        VStack(spacing: 0) {
            Canvas { context, size in
                let height = size.height
                func x(_ time: Double) -> Double { (time - report.axisStart) / span * size.width }
                let stops = stride(from: report.axisStart, through: report.axisEnd, by: 1800).map {
                    Gradient.Stop(color: sky(hour($0)), location: ($0 - report.axisStart) / span)
                }
                context.fill(Path(CGRect(origin: .zero, size: size)), with: .linearGradient(Gradient(stops: stops), startPoint: .zero, endPoint: CGPoint(x: size.width, y: 0)))

                // Sun at noon, moon over the last hour once the day reaches the evening.
                let noon = report.axisStart + (12 - hour(report.axisStart)) * 3600
                if noon >= report.axisStart && noon <= report.axisEnd { orb(&context, CGPoint(x: x(noon), y: height * 0.22), Color(dayReportHex: 0xF7C548)) }
                if hour(report.axisEnd - 1) >= 19 || hour(report.axisEnd - 1) < 5 {
                    let moon = CGPoint(x: size.width - 60, y: height * 0.2)
                    orb(&context, moon, Color(dayReportHex: 0xF4F1DE))
                    for (dx, dy) in [(-120.0, 40.0), (-105.0, 58.0), (-90.0, 72.0), (-180.0, 30.0)] {
                        context.fill(Path(ellipseIn: CGRect(x: moon.x + dx, y: moon.y + dy, width: 2.5, height: 2.5)), with: .color(.white.opacity(0.7)))
                    }
                }

                // Hills: a smoothed curve per period, tinted by its main category.
                let levels = report.curve.indices.map { i in
                    let window = report.curve[max(0, i - 1)...min(report.curve.count - 1, i + 1)]
                    return window.map(\.level).reduce(0, +) / Double(window.count)
                }
                let peak = max(0.2, levels.max() ?? 1)
                func y(_ level: Double) -> Double { height - 8 - level / peak * height * 0.55 }
                for (index, period) in report.periods.enumerated() {
                    let points = report.curve.indices.filter { report.curve[$0].period == index }
                    guard let first = points.first, let last = points.last else { continue }
                    var path = Path()
                    path.move(to: CGPoint(x: x(report.curve[first].time), y: height))
                    var previous = CGPoint(x: x(report.curve[first].time), y: height - 8)
                    path.addLine(to: previous)
                    for i in points {
                        let next = CGPoint(x: x(report.curve[i].time + 450), y: y(levels[i]))
                        path.addCurve(to: next, control1: CGPoint(x: (previous.x + next.x) / 2, y: previous.y), control2: CGPoint(x: (previous.x + next.x) / 2, y: next.y))
                        previous = next
                    }
                    let end = CGPoint(x: x(report.curve[last].time + 900), y: height - 8)
                    path.addCurve(to: end, control1: CGPoint(x: (previous.x + end.x) / 2, y: previous.y), control2: CGPoint(x: (previous.x + end.x) / 2, y: end.y))
                    path.addLine(to: CGPoint(x: end.x, y: height)); path.closeSubpath()
                    let color = ScreenStyle.color(period.category)
                    context.fill(path, with: .linearGradient(Gradient(colors: [color.opacity(0.95), color.opacity(0.55)]),
                                                             startPoint: CGPoint(x: 0, y: height * 0.4), endPoint: CGPoint(x: 0, y: height)))
                    // The middle of the hill's top, so a flat plateau keeps the crown centered.
                    let highest = points.map { levels[$0] }.max() ?? 0
                    let plateau = points.filter { levels[$0] >= highest * 0.95 }
                    if period.best, !plateau.isEmpty {
                        let top = plateau[plateau.count / 2]
                        let at = CGPoint(x: x(report.curve[top].time + 450), y: y(levels[top]))
                        context.draw(Text(period.emoji).font(.system(size: 22)), at: CGPoint(x: at.x, y: at.y - 22))
                        context.draw(Text("👑").font(.system(size: 20)), at: CGPoint(x: at.x, y: at.y - 50))
                    }
                }
                context.fill(Path(CGRect(x: 0, y: height - 8, width: size.width, height: 8)), with: .color(.black.opacity(0.25)))
                if let mark = report.breakMark { context.draw(Text("☕").font(.system(size: 16)), at: CGPoint(x: x(mark), y: height - 22)) }
            }
            .clipShape(UnevenRoundedRectangle(topLeadingRadius: 16, topTrailingRadius: 16))
            GeometryReader { geometry in
                ForEach(labels, id: \.self) { time in
                    Text(label(time)).font(labelFont).foregroundStyle(.secondary).fixedSize()
                        .position(x: min(max(24, (time - report.axisStart) / span * geometry.size.width), geometry.size.width - 24), y: 18)
                }
            }.frame(height: 36)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Activity from \(label(report.axisStart)) to \(label(report.axisEnd)) in \(report.periods.count) periods")
    }
    private func orb(_ context: inout GraphicsContext, _ center: CGPoint, _ color: Color) {
        context.fill(Path(ellipseIn: CGRect(x: center.x - 38, y: center.y - 38, width: 76, height: 76)), with: .color(color.opacity(0.18)))
        context.fill(Path(ellipseIn: CGRect(x: center.x - 24, y: center.y - 24, width: 48, height: 48)), with: .color(color))
    }
    private func label(_ time: Double) -> String {
        let value = Int(hour(time).rounded()) % 24
        return value == 0 ? "12 am" : value == 12 ? "noon" : value < 12 ? "\(value) am" : "\(value - 12) pm"
    }
}

private extension Color {
    init(dayReportHex hex: UInt32) { self.init(red: Double((hex >> 16) & 255)/255, green: Double((hex >> 8) & 255)/255, blue: Double(hex & 255)/255) }
}
