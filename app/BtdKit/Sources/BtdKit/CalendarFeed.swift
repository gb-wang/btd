import Foundation
import Observation

// What the calendar shows beside Plane work items: Google Calendar events and each day's screen time and report score. The server is the source;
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

public extension CalendarEvent {
    /// Each event under every local day it touches, all-day first then by start.
    /// Agrees with `occurs(on:)`, in one pass instead of one scan per day.
    static func byDay(_ events: [CalendarEvent], calendar: Calendar = .current) -> [String: [CalendarEvent]] {
        struct Placed { let event: CalendarEvent; let rank: Int; let start: Date }
        var days: [String: [Placed]] = [:]
        for event in events {
            guard let start = event.startDate, let end = event.endDate else { continue }
            let placed = Placed(event: event, rank: event.allDay ? 0 : 1, start: start)
            var day = calendar.startOfDay(for: start)
            // A zero-length event still belongs to the day it starts on.
            let limit = max(end, start.addingTimeInterval(1))
            while day < limit {
                days[DayKey.string(for: day, calendar: calendar), default: []].append(placed)
                guard let next = calendar.date(byAdding: .day, value: 1, to: day) else { break }
                day = next
            }
        }
        return days.mapValues { $0.sorted { ($0.rank, $0.start) < ($1.rank, $1.start) }.map(\.event) }
    }
}

public enum CalendarGrid {
    /// The six Monday-first weeks drawn for the month containing `anchor`.
    public static func month(of anchor: Date, calendar base: Calendar = .current) -> [Date] {
        var calendar = base; calendar.firstWeekday = 2
        guard let interval = calendar.dateInterval(of: .month, for: anchor) else { return [] }
        let offset = (calendar.component(.weekday, from: interval.start) + 5) % 7
        return (0..<42).compactMap { calendar.date(byAdding: .day, value: $0 - offset, to: interval.start) }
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

/// The score of a stored day report, for the calendar grid.
public struct DayScore: Codable, Sendable {
    public var date: String
    public var score: Int?
}

public extension BtdAPIClient {
    func calendarEvents(from: String, to: String) async throws -> CalendarEventsResponse {
        guard DayKey.valid(from), DayKey.valid(to) else { throw BtdError.invalidTask }
        return try await get("calendar/events?from=\(from)&to=\(to)")
    }
    func dayScores(from: String, to: String) async throws -> [DayScore] {
        guard DayKey.valid(from), DayKey.valid(to) else { throw BtdError.invalidTask }
        return try await get("screen-time/reports?from=\(from)&to=\(to)")
    }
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

/// One visible range of the calendar: events, screen time and scores.
@Observable @MainActor public final class CalendarModel {
    private var eventsByDay: [String: [CalendarEvent]] = [:]
    public private(set) var sources: [String: CalendarSource] = [:]
    public private(set) var connected = false
    public private(set) var screen: [String: ScreenSummary] = [:]
    public private(set) var scores: [String: Int] = [:]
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

    struct Snapshot: Codable, Sendable {
        var events: CalendarEventsResponse?
        var screen: ScreenOverview?
        var scores: [DayScore]
    }
    private enum Part: Sendable {
        case events(CalendarEventsResponse?), screen(ScreenOverview?), scores([DayScore]?)
    }
    /// Recently viewed ranges, so paging back through months touches neither disk nor network.
    private struct Loaded { var snapshot: Snapshot; var fetchedAt: Date? }
    @ObservationIgnored private var loaded: [String: Loaded] = [:]
    @ObservationIgnored private var recent: [String] = []
    private func remember(_ range: String, _ value: Loaded) {
        recent.removeAll { $0 == range }; recent.append(range)
        loaded[range] = value
        while recent.count > 12 { loaded[recent.removeFirst()] = nil }
    }
    public init(api: BtdAPIClient?, directory: URL?) { self.api = api; self.directory = directory }

    /// Demo and preview data, without a server.
    public init(preview events: [CalendarEvent], sources: [CalendarSource], screen: [String: ScreenSummary], scores: [String: Int], reports: [String: ScreenReportResponse] = [:]) {
        api = nil; directory = nil
        eventsByDay = CalendarEvent.byDay(events); self.sources = Dictionary(uniqueKeysWithValues: sources.map { ($0.id, $0) }); connected = !sources.isEmpty
        self.screen = screen; self.scores = scores; self.reports = reports
    }

    /// A model over the same account that browses its own range, sharing the disk cache.
    public func sibling() -> CalendarModel { api == nil ? self : CalendarModel(api: api, directory: directory) }

    public func events(on day: Date) -> [CalendarEvent] { events(onDay: DayKey.string(for: day)) }
    public func events(onDay key: String) -> [CalendarEvent] { eventsByDay[key] ?? [] }
    public func color(of event: CalendarEvent) -> String { sources[event.calendarId]?.color ?? "#8a8f98" }

    private func file(_ from: String, _ to: String) -> URL? { directory?.appendingPathComponent("calendar-\(from)-\(to).json") }
    private func show(_ feed: CalendarEventsResponse) {
        eventsByDay = CalendarEvent.byDay(feed.events); connected = feed.connected
        sources = Dictionary(uniqueKeysWithValues: feed.calendars.map { ($0.id, $0) })
        error = feed.error
    }
    private func show(_ overview: ScreenOverview?) { screen = Dictionary((overview?.days ?? []).map { ($0.date, $0.summary) }, uniquingKeysWith: { a, _ in a }) }
    private func show(_ values: [DayScore]) { scores = Dictionary(values.compactMap { s in s.score.map { (s.date, $0) } }, uniquingKeysWith: { a, _ in a }) }
    private func apply(_ snapshot: Snapshot) {
        if let feed = snapshot.events { show(feed) }
        show(snapshot.screen); show(snapshot.scores)
    }

    @concurrent private static func read<Value: Decodable & Sendable>(_ type: Value.Type, from file: URL) async -> Value? {
        guard let data = try? Data(contentsOf: file) else { return nil }
        return try? BtdJSON.decoder().decode(type, from: data)
    }
    @concurrent private static func write<Value: Encodable & Sendable>(_ value: Value, to file: URL) async {
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? BtdJSON.encoder().encode(value).write(to: file, options: .atomic)
    }

    /// Shows what is already known at once, then each server answer as it arrives,
    /// so a slow screen time query never holds back events. A range fetched within
    /// the last minute is not fetched again unless `force` is set.
    public func load(from: Date, to: Date, force: Bool = false) async {
        guard let api else { return }
        generation += 1; let current = generation
        let a = DayKey.string(for: from), b = DayKey.string(for: to), range = a + "|" + b
        var known = loaded[range]
        if known == nil, let file = file(a, b), let cached = await Self.read(Snapshot.self, from: file) {
            guard current == generation else { return }
            known = Loaded(snapshot: cached, fetchedAt: nil)
            remember(range, known!)
        }
        if let known { apply(known.snapshot) }
        if !force, let at = known?.fetchedAt, Date.now.timeIntervalSince(at) < 60 { loading = false; return }

        loading = true
        defer { if current == generation { loading = false } }
        var latest = known?.snapshot ?? Snapshot(events: nil, screen: nil, scores: [])
        var answered = false
        // Each part is optional: a token without screen time still shows events,
        // and a part that fails keeps its last copy.
        await withTaskGroup(of: Part.self) { group in
            group.addTask { .events(try? await api.calendarEvents(from: a, to: b)) }
            group.addTask { .screen(try? await api.screenTimeOverview(from: a, to: b)) }
            group.addTask { .scores(try? await api.dayScores(from: a, to: b)) }
            for await part in group {
                guard current == generation, !Task.isCancelled else { group.cancelAll(); return }
                switch part {
                case .events(let value?): latest.events = value; show(value); answered = true
                case .screen(let value?): latest.screen = value; show(value); answered = true
                case .scores(let value?): latest.scores = value; show(value)
                default: break
                }
            }
        }
        // Leaving the page cancels the requests; that is not being offline.
        guard current == generation, !Task.isCancelled else { return }
        guard answered else { error = "Offline: showing the last copy"; return }
        remember(range, Loaded(snapshot: latest, fetchedAt: .now))
        if let file = file(a, b) { await Self.write(latest, to: file) }
    }

    /// The day report beside the selected day; the server writes it, so there is no offline copy.
    public func report(for day: Date) async {
        let key = DayKey.string(for: day)
        guard let api, !fresh("report|" + key), let value = try? await api.screenTimeReport(key) else { return }
        reports[key] = value
    }
}
