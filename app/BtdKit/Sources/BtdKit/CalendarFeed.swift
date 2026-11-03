import Foundation
import Observation

// What the calendar shows beside tasks: Google Calendar events, the morning
// brief and each day's screen time and report score. The server is the source;
// the last answer for each range is cached so the calendar opens offline.

/// One Google Calendar event. Timed events carry UTC instants, all-day events
/// local dates with an exclusive end, as Google sends them.
public struct CalendarEvent: Codable, Sendable, Identifiable, Hashable {
    public var id: String
    public var calendarId: String
    public var title: String
    public var start: String
    public var end: String
    public var allDay: Bool
    public var location: String?
    public var link: String?
    public var description: String?
    /// A Google Meet link, when the event has one.
    public var meeting: String?
    public init(id: String, calendarId: String, title: String, start: String, end: String, allDay: Bool, location: String? = nil, link: String? = nil,
                description: String? = nil, meeting: String? = nil) {
        self.id = id; self.calendarId = calendarId; self.title = title; self.start = start; self.end = end; self.allDay = allDay; self.location = location; self.link = link
        self.description = description; self.meeting = meeting
    }
    public var startDate: Date? { allDay ? DayKey.date(from: start) : BtdJSON.date(start) }
    public var endDate: Date? { allDay ? DayKey.date(from: end) : BtdJSON.date(end) }
    /// Whether the event touches this local day.
    public func occurs(on day: Date, calendar: Calendar = .current) -> Bool {
        guard let start = startDate, let end = endDate,
              let next = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: day)) else { return false }
        let dayStart = calendar.startOfDay(for: day)
        // A zero-length event still belongs to the day it starts on.
        return start < next && (end > dayStart || (end == start && start >= dayStart))
    }
}
public struct CalendarSource: Codable, Sendable, Identifiable, Hashable {
    public var id: String
    public var name: String
    /// #rrggbb, the calendar's colour in Google.
    public var color: String
    public init(id: String, name: String, color: String) { self.id = id; self.name = name; self.color = color }
}
public struct CalendarEventsResponse: Codable, Sendable {
    public var connected: Bool
    public var syncedAt: Date?
    public var error: String?
    public var calendars: [CalendarSource]
    public var events: [CalendarEvent]
    public init(connected: Bool, syncedAt: Date? = nil, error: String? = nil, calendars: [CalendarSource], events: [CalendarEvent]) {
        self.connected = connected; self.syncedAt = syncedAt; self.error = error; self.calendars = calendars; self.events = events
    }
}
public struct GoogleCalendarStatus: Codable, Sendable {
    public struct Calendar: Codable, Sendable, Identifiable {
        public var id: String
        public var name: String
        public var color: String
        public var primary: Bool
        public var enabled: Bool
    }
    /// The server has a Google OAuth client.
    public var configured: Bool
    public var connected: Bool
    public var email: String?
    public var syncedAt: Date?
    public var error: String?
    public var calendars: [Calendar]
}

/// The weather and mood line for one calendar cell.
public struct BriefDay: Codable, Sendable, Identifiable {
    public struct Weather: Codable, Sendable {
        /// sun, partly, cloud, rain, storm, snow or fog.
        public var glyph: String
        public var high: Int
        public var low: Int
        public var headline: String
        public init(glyph: String, high: Int, low: Int, headline: String) { self.glyph = glyph; self.high = high; self.low = low; self.headline = headline }
    }
    public init(date: String, forecast: Bool, mood: String?, weather: Weather, alerts: Int) {
        self.date = date; self.forecast = forecast; self.mood = mood; self.weather = weather; self.alerts = alerts
    }
    public var id: String { date }
    public var date: String
    /// A forecast from the newest brief, not that day's own brief.
    public var forecast: Bool
    public var mood: String?
    public var weather: Weather
    public var alerts: Int
}

/// A whole morning brief, as the server stores it.
public struct MorningBrief: Codable, Sendable {
    public struct Forecast: Codable, Sendable {
        public var label: String?
        public var brief: String?
        public var headline: String?
        public var detail: String?
        public var high: Int
        public var low: Int
        public var wind: String?
        public var precipChance: Int?
        public var glyph: String?
        enum CodingKeys: String, CodingKey { case label, brief, headline, detail, high, low, wind, glyph, precipChance = "precip_chance" }
    }
    public struct Alert: Codable, Sendable, Hashable { public var event: String; public var severity: String; public var summary: String; public var expires: String? }
    public struct Weather: Codable, Sendable { public var today: Forecast; public var tomorrow: Forecast?; public var dayAfter: Forecast?; public var alerts: [Alert]?
        enum CodingKeys: String, CodingKey { case today, tomorrow, alerts, dayAfter = "day_after" } }
    public struct News: Codable, Sendable, Hashable { public var title: String; public var source: String?; public var category: String?; public var whyItMatters: String?; public var url: String
        enum CodingKeys: String, CodingKey { case title, source, category, url, whyItMatters = "why_it_matters" } }
    public struct Repo: Codable, Sendable, Hashable { public var name: String; public var description: String?; public var language: String?; public var starsToday: Int?; public var url: String; public var note: String?
        enum CodingKeys: String, CodingKey { case name, description, language, url, note, starsToday = "stars_today" } }
    public struct Story: Codable, Sendable, Hashable { public var title: String; public var url: String; public var hnUrl: String?; public var points: Int?; public var comments: Int?; public var takeaway: String?
        enum CodingKeys: String, CodingKey { case title, url, points, comments, takeaway, hnUrl = "hn_url" } }
    public struct Product: Codable, Sendable, Hashable { public var name: String; public var category: String?; public var pitch: String; public var url: String; public var whyYou: String?
        enum CodingKeys: String, CodingKey { case name, category, pitch, url, whyYou = "why_you" } }
    public struct Feed: Codable, Sendable, Hashable { public var title: String; public var feed: String; public var summary: String?; public var url: String }
    public struct Track: Codable, Sendable { public var trackId: String; public var mood: String?
        enum CodingKeys: String, CodingKey { case mood, trackId = "track_id" } }

    public var date: String
    public var moodLine: String
    public var weather: Weather
    public var news: [News]
    public var github: [Repo]
    public var hackernews: [Story]
    public var indie: [Product]
    public var feeds: [Feed]
    public var city: String?
    public var spotify: Track?
    enum CodingKeys: String, CodingKey { case date, weather, news, github, hackernews, indie, feeds, city, spotify, moodLine = "mood_line" }
    public init(from decoder: any Decoder) throws {
        // Briefs imported from the former archive can lack later sections.
        let c = try decoder.container(keyedBy: CodingKeys.self)
        date = try c.decode(String.self, forKey: .date); moodLine = try c.decodeIfPresent(String.self, forKey: .moodLine) ?? ""
        weather = try c.decode(Weather.self, forKey: .weather)
        news = try c.decodeIfPresent([News].self, forKey: .news) ?? []; github = try c.decodeIfPresent([Repo].self, forKey: .github) ?? []
        hackernews = try c.decodeIfPresent([Story].self, forKey: .hackernews) ?? []; indie = try c.decodeIfPresent([Product].self, forKey: .indie) ?? []
        feeds = try c.decodeIfPresent([Feed].self, forKey: .feeds) ?? []; city = try c.decodeIfPresent(String.self, forKey: .city)
        spotify = try? c.decodeIfPresent(Track.self, forKey: .spotify)
    }
    public var spotifyURL: URL? { spotify.flatMap { URL(string: "https://open.spotify.com/track/\($0.trackId)") } }
}
public struct MorningBriefResponse: Codable, Sendable {
    public struct Build: Codable, Sendable { public var date: String; public var status: String; public var stage: String; public var detail: String }
    public var brief: MorningBrief?
    public var enabled: Bool
    public var buildHour: Int?
    public var timeZone: String?
    public var lastBuild: Build?
}
/// The score of a stored day report, for the calendar grid.
public struct DayScore: Codable, Sendable {
    public var date: String
    public var score: Int?
}

public extension BtdAPIClient {
    func calendarEvents(from: String, to: String) async throws -> CalendarEventsResponse {
        guard TaskGrammar.validDay(from), TaskGrammar.validDay(to) else { throw BtdError.invalidTask }
        return try await get("calendar/events?from=\(from)&to=\(to)")
    }
    func briefDays(from: String, to: String) async throws -> [BriefDay] {
        guard TaskGrammar.validDay(from), TaskGrammar.validDay(to) else { throw BtdError.invalidTask }
        struct Reply: Decodable, Sendable { var days: [BriefDay] }
        let reply: Reply = try await get("brief/days?from=\(from)&to=\(to)")
        return reply.days
    }
    func morningBrief(_ date: String) async throws -> MorningBriefResponse {
        guard TaskGrammar.validDay(date) else { throw BtdError.invalidTask }
        return try await get("brief?date=\(date)")
    }
    func dayScores(from: String, to: String) async throws -> [DayScore] {
        guard TaskGrammar.validDay(from), TaskGrammar.validDay(to) else { throw BtdError.invalidTask }
        return try await get("screen-time/reports?from=\(from)&to=\(to)")
    }
    /// Starts building today's brief on the server; the reply has its build status.
    func buildBrief() async throws -> MorningBriefResponse { try await post("brief/build", body: [:]) }
    func googleStatus() async throws -> GoogleCalendarStatus { try await get("google/status") }
    /// The consent page to open in a browser.
    func googleConnect() async throws -> URL {
        struct Reply: Decodable, Sendable { var url: URL }
        let reply: Reply = try await post("google/connect", body: [:])
        guard reply.url.scheme == "https", reply.url.host == "accounts.google.com" else { throw BtdError.invalidResponse }
        return reply.url
    }
    func setGoogleCalendar(_ id: String, enabled: Bool) async throws -> GoogleCalendarStatus {
        try await post("google/calendars", body: ["id": .string(id), "enabled": .bool(enabled)])
    }
    func syncGoogle() async throws -> GoogleCalendarStatus { try await post("google/sync", body: [:]) }
    func disconnectGoogle() async throws -> GoogleCalendarStatus { try await post("google/disconnect", body: [:]) }
}

/// One visible range of the calendar: events, weather, screen time and scores.
@Observable @MainActor public final class CalendarModel {
    public private(set) var events: [CalendarEvent] = []
    public private(set) var sources: [String: CalendarSource] = [:]
    public private(set) var connected = false
    public private(set) var briefDays: [String: BriefDay] = [:]
    public private(set) var screen: [String: ScreenSummary] = [:]
    public private(set) var scores: [String: Int] = [:]
    public private(set) var briefs: [String: MorningBriefResponse] = [:]
    public private(set) var reports: [String: ScreenReportResponse] = [:]
    public private(set) var error: String?
    public private(set) var loading = false
    @ObservationIgnored private let api: BtdAPIClient?
    @ObservationIgnored private let directory: URL?
    @ObservationIgnored private var generation = 0
    /// Selecting a day again within a minute uses what was already fetched.
    @ObservationIgnored private var fetchedAt: [String: Date] = [:]
    private func fresh(_ key: String) -> Bool {
        if let at = fetchedAt[key], Date.now.timeIntervalSince(at) < 60 { return true }
        fetchedAt[key] = .now
        return false
    }

    struct Snapshot: Codable {
        var events: CalendarEventsResponse?
        var briefDays: [BriefDay]
        var screen: ScreenOverview?
        var scores: [DayScore]
    }
    public init(api: BtdAPIClient?, directory: URL?) { self.api = api; self.directory = directory }

    /// Demo and preview data, without a server.
    public init(preview events: [CalendarEvent], sources: [CalendarSource], briefDays: [BriefDay], screen: [String: ScreenSummary], scores: [String: Int], briefs: [String: MorningBriefResponse] = [:], reports: [String: ScreenReportResponse] = [:]) {
        api = nil; directory = nil
        self.events = events; self.sources = Dictionary(uniqueKeysWithValues: sources.map { ($0.id, $0) }); connected = !sources.isEmpty
        self.briefDays = Dictionary(uniqueKeysWithValues: briefDays.map { ($0.date, $0) }); self.screen = screen; self.scores = scores; self.briefs = briefs; self.reports = reports
    }

    public func events(on day: Date) -> [CalendarEvent] {
        events.filter { $0.occurs(on: day) }.sorted { ($0.allDay ? 0 : 1, $0.startDate ?? .distantPast) < ($1.allDay ? 0 : 1, $1.startDate ?? .distantPast) }
    }
    public func color(of event: CalendarEvent) -> String { sources[event.calendarId]?.color ?? "#8a8f98" }

    private func file(_ from: String, _ to: String) -> URL? { directory?.appendingPathComponent("calendar-\(from)-\(to).json") }
    private func apply(_ snapshot: Snapshot) {
        if let feed = snapshot.events {
            events = feed.events; connected = feed.connected
            sources = Dictionary(uniqueKeysWithValues: feed.calendars.map { ($0.id, $0) })
            error = feed.error
        }
        briefDays = Dictionary(snapshot.briefDays.map { ($0.date, $0) }, uniquingKeysWith: { a, _ in a })
        screen = Dictionary((snapshot.screen?.days ?? []).map { ($0.date, $0.summary) }, uniquingKeysWith: { a, _ in a })
        scores = Dictionary(snapshot.scores.compactMap { s in s.score.map { (s.date, $0) } }, uniquingKeysWith: { a, _ in a })
    }

    /// Shows the cached range at once, then the server's answer.
    public func load(from: Date, to: Date) async {
        guard let api else { return }
        generation += 1; let current = generation
        let a = DayKey.string(for: from), b = DayKey.string(for: to)
        if let file = file(a, b), let data = try? Data(contentsOf: file), let cached = try? BtdJSON.decoder().decode(Snapshot.self, from: data) { apply(cached) }
        loading = true
        defer { if current == generation { loading = false } }
        // Each part is optional: a token without screen time still shows events.
        async let events = try? api.calendarEvents(from: a, to: b)
        async let days = try? api.briefDays(from: a, to: b)
        async let overview = try? api.screenTimeOverview(from: a, to: b)
        async let scores = try? api.dayScores(from: a, to: b)
        let (feed, weather, screen, score) = await (events, days, overview, scores)
        guard current == generation else { return }
        if feed == nil && weather == nil && screen == nil {
            error = "Offline: showing the last copy"
            return
        }
        let snapshot = Snapshot(events: feed, briefDays: weather ?? [], screen: screen, scores: score ?? [])
        apply(snapshot)
        if let file = file(a, b), let directory {
            try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try? BtdJSON.encoder().encode(snapshot).write(to: file, options: .atomic)
        }
    }

    /// The day report beside the selected day; the server writes it, so there is no offline copy.
    public func report(for day: Date) async {
        let key = DayKey.string(for: day)
        guard let api, !fresh("report|" + key), let value = try? await api.screenTimeReport(key) else { return }
        reports[key] = value
    }

    public func brief(for day: Date) async {
        let key = DayKey.string(for: day)
        guard let api, !fresh("brief|" + key) else { return }
        let file = directory?.appendingPathComponent("brief-\(key).json")
        if briefs[key] == nil, let file, let data = try? Data(contentsOf: file), let cached = try? BtdJSON.decoder().decode(MorningBriefResponse.self, from: data) { briefs[key] = cached }
        guard let value = try? await api.morningBrief(key) else { return }
        briefs[key] = value
        if value.brief != nil, let file, let directory {
            try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try? BtdJSON.encoder().encode(value).write(to: file, options: .atomic)
        }
    }
}
