#if DEBUG
import Foundation
import BtdKit

/// Synthetic calendar data for demo mode and screenshots: no real events.
enum CalendarPreview {
    static func model(around now: Date = .now) -> CalendarModel {
        let calendar = Calendar.current
        let today = calendar.startOfDay(for: now)
        func at(_ day: Int, _ hour: Int, _ minute: Int = 0) -> String {
            BtdJSON.instant(calendar.date(byAdding: .minute, value: hour * 60 + minute, to: calendar.date(byAdding: .day, value: day, to: today)!)!)
        }
        func date(_ day: Int) -> String { DayKey.string(for: calendar.date(byAdding: .day, value: day, to: today)!) }
        let sources = [CalendarSource(id: "personal", name: "Personal", color: "#4f9d8f"), CalendarSource(id: "classes", name: "Classes", color: "#8d7ccc"),
                       CalendarSource(id: "holidays", name: "Holidays", color: "#829aab")]
        var events: [CalendarEvent] = []
        for offset in -35...35 {
            let weekday = calendar.component(.weekday, from: calendar.date(byAdding: .day, value: offset, to: today)!)
            if [2, 4, 6].contains(weekday) {
                events.append(CalendarEvent(id: "lecture\(offset)", calendarId: "classes", title: "Synthetic lecture", start: at(offset, 11), end: at(offset, 11, 50), allDay: false, location: "Hall 2"))
                events.append(CalendarEvent(id: "lab\(offset)", calendarId: "classes", title: "Programming lab", start: at(offset, 15), end: at(offset, 16, 15), allDay: false))
            }
            if [3, 5].contains(weekday) {
                events.append(CalendarEvent(id: "seminar\(offset)", calendarId: "classes", title: "Writing seminar", start: at(offset, 9), end: at(offset, 10, 15), allDay: false))
            }
            if weekday == 5 { events.append(CalendarEvent(id: "review\(offset)", calendarId: "personal", title: "Weekly review", start: at(offset, 19), end: at(offset, 20), allDay: false)) }
        }
        events.append(CalendarEvent(id: "call", calendarId: "personal", title: "Design call", start: at(0, 13), end: at(0, 14), allDay: false, location: "Synthetic Library, Room 2",
                                    link: "https://calendar.google.com", description: "Agenda:\nReview the calendar layout", meeting: "https://meet.google.com/synthetic"))
        events.append(CalendarEvent(id: "overlap", calendarId: "personal", title: "Office hours", start: at(0, 13, 30), end: at(0, 14, 30), allDay: false))
        events.append(CalendarEvent(id: "holiday", calendarId: "holidays", title: "Synthetic holiday", start: date(8), end: date(9), allDay: true))
        events.append(CalendarEvent(id: "trip", calendarId: "personal", title: "Weekend trip", start: date(4), end: date(6), allDay: true))

        var screen: [String: ScreenSummary] = [:], scores: [String: Int] = [:]
        for offset in -35...0 {
            let day = calendar.date(byAdding: .day, value: offset, to: today)!
            if let summary = ScreenTimePreview.day(day).summary { screen[date(offset)] = summary }
            if offset < 0 { scores[date(offset)] = 40 + (offset * 13 + 400) % 55 }
        }
        return CalendarModel(preview: events, sources: sources, screen: screen, scores: scores)
    }
}
#endif
