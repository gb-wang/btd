import SwiftUI
import BtdKit

public enum CalendarStyle {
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
