#if DEBUG
import Foundation
import BtdKit

/// Synthetic calendar data for demo mode and screenshots: no real events or briefs.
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
                                    link: "https://calendar.google.com", description: "Agenda:\nReview the calendar layout\nDecide on the brief sheet", meeting: "https://meet.google.com/synthetic"))
        events.append(CalendarEvent(id: "overlap", calendarId: "personal", title: "Office hours", start: at(0, 13, 30), end: at(0, 14, 30), allDay: false))
        events.append(CalendarEvent(id: "holiday", calendarId: "holidays", title: "Synthetic holiday", start: date(8), end: date(9), allDay: true))
        events.append(CalendarEvent(id: "trip", calendarId: "personal", title: "Weekend trip", start: date(4), end: date(6), allDay: true))

        let glyphs = ["sun", "partly", "cloud", "rain", "partly", "fog", "sun"]
        var days: [BriefDay] = []
        for offset in -30...2 {
            let glyph = glyphs[(offset + 70) % glyphs.count], high = 58 + (offset * 7 + 70) % 14
            days.append(BriefDay(date: date(offset), forecast: offset > 0, mood: offset > 0 ? nil : "A synthetic day.",
                                 weather: .init(glyph: glyph, high: high, low: high - 11, headline: "Synthetic weather"), alerts: 0))
        }
        var screen: [String: ScreenSummary] = [:], scores: [String: Int] = [:]
        for offset in -35...0 {
            let day = calendar.date(byAdding: .day, value: offset, to: today)!
            if let summary = ScreenTimePreview.day(day).summary { screen[date(offset)] = summary }
            if offset < 0 { scores[date(offset)] = 40 + (offset * 13 + 400) % 55 }
        }
        let reply = try! BtdJSON.decoder().decode(MorningBriefResponse.self, from: Data(brief(date(0)).utf8))
        return CalendarModel(preview: events, sources: sources, briefDays: days, screen: screen, scores: scores, briefs: [date(0): reply])
    }

    private static func brief(_ date: String) -> String {
        """
        {"enabled":true,"buildHour":8,"lastBuild":null,"brief":{"date":"\(date)","mood_line":"Fog lifts by mid-morning into a mild, mostly sunny day, so the walk between classes is the easy part.",
        "weather":{"today":{"headline":"Morning fog, then mostly sunny","detail":"It starts near 50° with patchy fog until about nine, so bring a light jacket. By early afternoon it is near 69°, comfortable in a t-shirt, and no umbrella is needed.","high":70,"low":53,"glyph":"partly","precip_chance":2},
        "tomorrow":{"label":"Tomorrow","brief":"Fog early, then sunny with a high near 74.","high":74,"low":60,"glyph":"fog"},
        "day_after":{"label":"Thursday","brief":"Light rain likely by evening; pack an umbrella.","high":72,"low":61,"glyph":"rain"},"alerts":[]},
        "news":[{"title":"Synthetic research lab publishes an open model card","source":"Fixture Wire","category":"AI","why_it_matters":"A fixture headline standing in for a real story in demo mode.","url":"https://example.com/news/1"},
        {"title":"Synthetic city approves a transit pilot","source":"Example Daily","category":"US","why_it_matters":"Placeholder copy that shows how a second item wraps across two lines in the inspector.","url":"https://example.com/news/2"}],
        "hackernews":[{"title":"Show HN: A synthetic static site generator","url":"https://example.com/hn/1","hn_url":"https://news.ycombinator.com/item?id=1","points":812,"comments":214,"takeaway":"A fixture takeaway about why the thread is worth reading."}],
        "github":[{"name":"example/synthetic-agent","description":"A fixture repository.","language":"Swift","stars_today":1204,"url":"https://github.com/example/synthetic-agent","note":"Placeholder note on why it is trending."}],
        "indie":[{"name":"Fixture Notes","category":"Note-taking","pitch":"A synthetic markdown notes app.","url":"https://example.com/indie","why_you":"Placeholder reason it fits the reader."}],
        "feeds":[{"title":"Synthetic feed item","feed":"Example Feed","summary":"A one-line fixture summary.","url":"https://example.com/feed"}],
        "spotify":{"track_id":"4NHQUGzhtTLFvgF5SZesLK","mood":"mellow indie morning coffee"}}}
        """
    }
}
#endif
