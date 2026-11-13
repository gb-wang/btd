import SwiftUI
import BtdKit

// Pieces of the calendar shared by the Mac and iPhone: weather glyphs, event
// colour, the category strip and the morning brief's sections.

public enum CalendarStyle {
    /// The brief's weather glyph as an SF Symbol.
    public static func symbol(_ glyph: String) -> String {
        switch glyph {
        case "sun": "sun.max"
        case "partly": "cloud.sun"
        case "cloud": "cloud"
        case "rain": "cloud.rain"
        case "storm": "cloud.bolt.rain"
        case "snow": "cloud.snow"
        case "fog": "cloud.fog"
        default: "thermometer.medium"
        }
    }
    /// A Google calendar's #rrggbb colour.
    public static func color(_ hex: String) -> Color {
        let value = UInt32(hex.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0x8A8F98
        return Color(red: Double((value >> 16) & 255) / 255, green: Double((value >> 8) & 255) / 255, blue: Double(value & 255) / 255)
    }
    public static func time(_ date: Date) -> String { date.formatted(.dateTime.hour(.twoDigits(amPM: .omitted)).minute()) }
    public static func range(_ event: CalendarEvent) -> String {
        guard !event.allDay, let start = event.startDate, let end = event.endDate else { return "All day" }
        return time(start) + "–" + time(end)
    }
}

/// Glyph and high/low, e.g. ☁ 70°/53°. Forecasts are quieter than recorded days.
public struct WeatherLabel: View {
    let weather: BriefDay.Weather
    let forecast: Bool
    let font: Font
    let showLow: Bool
    public init(_ weather: BriefDay.Weather, forecast: Bool = false, font: Font = .caption, showLow: Bool = true) {
        self.weather = weather; self.forecast = forecast; self.font = font; self.showLow = showLow
    }
    public var body: some View {
        HStack(spacing: 3) {
            Image(systemName: CalendarStyle.symbol(weather.glyph)).symbolRenderingMode(.hierarchical)
            Text(showLow ? "\(weather.high)°/\(weather.low)°" : "\(weather.high)°").monospacedDigit()
        }.font(font).foregroundStyle(.secondary).opacity(forecast ? 0.7 : 1)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(forecast ? "Forecast" : "Weather"): \(weather.headline), high \(weather.high), low \(weather.low)")
    }
}

/// One day's screen time by hour, coloured by category, drawn top to bottom.
/// `hourly` is 24 maps of category to seconds; each hour fills `hourHeight`.
public struct HourStrip: View {
    let hourly: [[String: Double]]
    let hourHeight: CGFloat
    public init(hourly: [[String: Double]], hourHeight: CGFloat) { self.hourly = hourly; self.hourHeight = hourHeight }
    public var body: some View {
        Canvas { context, size in
            for (hour, counts) in hourly.prefix(24).enumerated() {
                var y = CGFloat(hour) * hourHeight
                for key in ScreenStyle.keys(counts) {
                    let height = hourHeight * min(1, CGFloat((counts[key] ?? 0) / 3600))
                    guard height > 0.5 else { continue }
                    context.fill(Path(CGRect(x: 0, y: y, width: size.width, height: height)), with: .color(ScreenStyle.color(key)))
                    y += height
                }
            }
        }.accessibilityHidden(true)
    }
}

/// Fonts for the brief, so the Mac's SN Pro and the iPhone's text styles share one layout.
public struct BriefFonts: Sendable {
    public var lead: Font, title: Font, body: Font, meta: Font, heading: Font
    public init(lead: Font = .title3.weight(.medium), title: Font = .body.weight(.medium), body: Font = .body, meta: Font = .caption, heading: Font = .subheadline.weight(.semibold)) {
        self.lead = lead; self.title = title; self.body = body; self.meta = meta; self.heading = heading
    }
}

/// The morning brief: mood line, weather, then each curated section with a link out.
public struct MorningBriefSections: View {
    let brief: MorningBrief
    let fonts: BriefFonts
    let hairline: Color
    public init(brief: MorningBrief, fonts: BriefFonts = BriefFonts(), hairline: Color = Color.white.opacity(0.06)) {
        self.brief = brief; self.fonts = fonts; self.hairline = hairline
    }
    public var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            Text(brief.moodLine).font(fonts.lead).fixedSize(horizontal: false, vertical: true)
            weather
            if !brief.news.isEmpty {
                section("News", count: brief.news.count) {
                    ForEach(brief.news, id: \.self) { item in
                        entry(item.title, link: item.url, meta: [item.source, item.category].compactMap { $0 }.joined(separator: " · "), detail: item.whyItMatters)
                    }
                }
            }
            if !brief.hackernews.isEmpty {
                section("Hacker News", count: brief.hackernews.count) {
                    ForEach(brief.hackernews, id: \.self) { item in
                        entry(item.title, link: item.url, meta: [item.points.map { "\($0) points" }, item.comments.map { "\($0) comments" }].compactMap { $0 }.joined(separator: " · "),
                              detail: item.takeaway, secondary: item.hnUrl.map { ("Discussion", $0) })
                    }
                }
            }
            if !brief.github.isEmpty {
                section("GitHub trending", count: brief.github.count) {
                    ForEach(brief.github, id: \.self) { item in
                        entry(item.name, link: item.url, meta: [item.language, item.starsToday.map { "\($0.formatted()) stars today" }].compactMap { $0 }.joined(separator: " · "),
                              detail: item.note ?? item.description)
                    }
                }
            }
            if !brief.indie.isEmpty {
                section("Indie", count: brief.indie.count) {
                    ForEach(brief.indie, id: \.self) { item in
                        entry(item.name, link: item.url, meta: item.category ?? "", detail: [item.pitch, item.whyYou].compactMap { $0 }.joined(separator: " "))
                    }
                }
            }
            if !brief.feeds.isEmpty {
                section("From your feeds", count: brief.feeds.count) {
                    ForEach(brief.feeds, id: \.self) { item in entry(item.title, link: item.url, meta: item.feed, detail: item.summary) }
                }
            }
            if let url = brief.spotifyURL {
                section("Music", count: nil) {
                    Link(destination: url) {
                        Label(brief.spotify?.mood.map { "Open in Spotify · \($0)" } ?? "Open in Spotify", systemImage: "music.note")
                    }.font(fonts.body)
                }
            }
        }
    }

    private var weather: some View {
        let today = brief.weather.today
        return VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Image(systemName: CalendarStyle.symbol(today.glyph ?? "")).symbolRenderingMode(.hierarchical)
                Text(today.headline ?? "Weather").font(fonts.title)
                Spacer(minLength: 8)
                Text("\(today.high)°/\(today.low)°").font(fonts.title).monospacedDigit()
            }
            if let detail = today.detail { Text(detail).font(fonts.body).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
            ForEach(Array([brief.weather.tomorrow, brief.weather.dayAfter].compactMap { $0 }.enumerated()), id: \.offset) { _, day in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Image(systemName: CalendarStyle.symbol(day.glyph ?? "")).symbolRenderingMode(.hierarchical).frame(width: 18)
                    Text(day.label ?? "").font(fonts.meta.weight(.medium)).frame(width: 74, alignment: .leading)
                    Text(day.brief ?? "").font(fonts.meta).foregroundStyle(.secondary).lineLimit(2)
                    Spacer(minLength: 4)
                    Text("\(day.high)°/\(day.low)°").font(fonts.meta).monospacedDigit().foregroundStyle(.secondary)
                }
            }
            ForEach(brief.weather.alerts ?? [], id: \.self) { alert in
                Label { Text("\(alert.event): \(alert.summary)").fixedSize(horizontal: false, vertical: true) }
                    icon: { Image(systemName: "exclamationmark.triangle.fill") }
                    .font(fonts.meta).foregroundStyle(Color(red: 0.95, green: 0.6, blue: 0.29))
            }
        }
    }

    private func section<Content: View>(_ title: String, count: Int?, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 6) {
                Text(title).font(fonts.heading)
                if let count { Text("\(count)").font(fonts.meta).foregroundStyle(.secondary).monospacedDigit() }
            }
            Rectangle().fill(hairline).frame(height: 1)
            content()
        }
    }

    @ViewBuilder private func entry(_ title: String, link: String, meta: String, detail: String?, secondary: (String, String)? = nil) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            if let url = URL(string: link), url.scheme == "https" || url.scheme == "http" {
                Link(destination: url) { Text(title).font(fonts.title).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true) }
                    .foregroundStyle(.primary)
            } else { Text(title).font(fonts.title) }
            if !meta.isEmpty || secondary != nil {
                HStack(spacing: 6) {
                    if !meta.isEmpty { Text(meta) }
                    if let secondary, let url = URL(string: secondary.1) { Link(secondary.0, destination: url) }
                }.font(fonts.meta).foregroundStyle(.secondary)
            }
            if let detail, !detail.isEmpty { Text(detail).font(fonts.meta).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
        }
    }
}
