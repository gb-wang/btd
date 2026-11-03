import Foundation
import Testing
@testable import BtdKit

struct CalendarFeedTests {
    private var calendar: Calendar { var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "America/New_York")!; return c }
    private func day(_ value: Int) -> Date { calendar.date(from: DateComponents(year: 2026, month: 11, day: value, hour: 12))! }

    @Test func timedEventsLandOnTheirLocalDay() {
        // 23:30 to 00:30 Eastern crosses midnight, so it touches both days.
        let late = CalendarEvent(id: "a", calendarId: "c", title: "Synthetic late call", start: "2026-11-05T04:30:00.000Z", end: "2026-11-05T05:30:00.000Z", allDay: false)
        #expect(late.occurs(on: day(4), calendar: calendar))
        #expect(late.occurs(on: day(5), calendar: calendar))
        #expect(!late.occurs(on: day(6), calendar: calendar))
    }

    @Test func allDayEndIsExclusive() {
        let holiday = CalendarEvent(id: "b", calendarId: "c", title: "Synthetic holiday", start: "2026-11-11", end: "2026-11-12", allDay: true)
        #expect(holiday.occurs(on: day(11)))
        #expect(!holiday.occurs(on: day(12)))
    }

    @Test func decodesServerPayloads() throws {
        let events = ##"{"connected":true,"syncedAt":"2026-11-03T12:00:00.000Z","error":null,"calendars":[{"id":"c","name":"Personal","color":"#4f9d8f"}],"events":[{"id":"e1","calendarId":"c","title":"Synthetic","start":"2026-11-04T20:00:00.000Z","end":"2026-11-04T21:00:00.000Z","allDay":false,"location":null,"link":null}]}"##
        let feed = try BtdJSON.decoder().decode(CalendarEventsResponse.self, from: Data(events.utf8))
        #expect(feed.events.first?.startDate == BtdJSON.date("2026-11-04T20:00:00.000Z"))
        // An imported brief may have only the weather and mood line.
        let brief = #"{"brief":{"date":"2026-10-01","mood_line":"Synthetic.","weather":{"today":{"headline":"Sun","detail":"x","high":60,"low":50,"glyph":"sun","precip_chance":5},"tomorrow":{"label":"Fri","brief":"x","high":61,"low":51},"day_after":{"label":"Sat","brief":"x","high":62,"low":52},"alerts":[]},"spotify":{"track_id":"synthetic","mood":"calm"}},"enabled":false,"buildHour":8,"lastBuild":null}"#
        let reply = try BtdJSON.decoder().decode(MorningBriefResponse.self, from: Data(brief.utf8))
        #expect(reply.brief?.weather.today.precipChance == 5)
        #expect(reply.brief?.news.isEmpty == true)
        #expect(reply.brief?.spotifyURL?.absoluteString == "https://open.spotify.com/track/synthetic")
        let days = #"{"date":"2026-11-04","forecast":true,"mood":null,"weather":{"glyph":"fog","high":74,"low":60,"headline":"Fog"},"alerts":0}"#
        #expect(try BtdJSON.decoder().decode(BriefDay.self, from: Data(days.utf8)).forecast)
    }
}
