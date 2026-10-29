import Foundation

/// Legacy parser reused for capture compatibility. Canonical btd fields own saved tasks:
/// a memo is a task if and only if it has a `- [ ]` / `- [/]` / `- [x]` line,
/// and it is done when every such line is checked. `[/]` is in progress. Dates live beside their line as
/// `due:YYYY-MM-DD`. Port of `shared/lib/lineTasks.ts` — keep them in sync.
/// The checkbox mark: `[ ]` open, `[/]` doing, `[x]` done.
public enum TaskStatus: String, Hashable, Sendable {
    case backlog, open, doing, done

    public var mark: String {
        switch self {
        case .backlog: "?"
        case .open: " "
        case .doing: "/"
        case .done: "x"
        }
    }

    public init(mark: String) {
        switch mark.trimmingCharacters(in: .whitespaces).lowercased() {
        case "?": self = .backlog
        case "x": self = .done
        case "/": self = .doing
        default: self = .open
        }
    }
    /// Board order: Backlog, To do, Doing, Done.
    public static let stages: [TaskStatus] = [.backlog, .open, .doing, .done]

    /// One tap on the stage ring moves forward; Done reopens to To do, never back to Backlog.
    public var next: TaskStatus { self == .done ? .open : Self.stages[Self.stages.firstIndex(of: self)! + 1] }

    /// A swipe back one stage; Backlog stays put.
    public var previous: TaskStatus { self == .backlog ? .backlog : Self.stages[Self.stages.firstIndex(of: self)! - 1] }
}

public struct LineTask: Hashable, Sendable {
    /// 0-based line index in the (normalized) markdown.
    public var line: Int
    /// Line text without the marker and without `due:` or `!` tokens.
    public var text: String
    public var checked: Bool
    public var status: TaskStatus = .open
    /// 0–3 from a standalone `!`, `!!` or `!!!` (the highest on the line wins).
    public var importance: Int = 0
    /// `YYYY-MM-DD`; inherited from the note's single dated line when unset.
    public var due: String?
    /// The line's own `due:` token: nil = none written, `.some(nil)` = `due:none`.
    public var explicitDue: String??
    public var indent: Int

    public var important: Bool { importance > 0 }
}

public enum LineTasks {
    // `-[]`, `- []`, `* [x]`, `+ [ ]` … (same pattern as the web).
    private static let checkbox = try! NSRegularExpression(pattern: #"^([ \t]*)(?:[-*+])[ \t]*\[([ xX/?]?)\][ \t]*(.*)$"#)
    private static let dueToken = try! NSRegularExpression(pattern: #"(^|\s)due:([^\s]+)"#, options: [.caseInsensitive])
    /// `!`–`!!!` alone or glued to a word's start (`!!today`), or `!!`/`!!!` glued
    /// to its end (`call mom!!`); `hi!`, `!=` and `!!!!` stay text. Same as the web.
    public static let importanceMarks = try! NSRegularExpression(pattern: #"(?<=^|\s)!{1,3}(?![!=])|(?<=[^\s!])!{2,3}(?=\s|$)"#)
    /// `#back`/`#backlog`, `#todo`, `#doing`, `#done` on a task line set its stage
    /// and are dropped, so they never become tags. The last one wins.
    public static let stageTag = try! NSRegularExpression(pattern: #"(^|\s)#(backlog|back|todo|doing|done)(?=\s|$)"#, options: [.caseInsensitive])
    public static let stageTags: [String: TaskStatus] = ["back": .backlog, "backlog": .backlog, "todo": .open, "doing": .doing, "done": .done]

    /// A task line's text without stage tags, and the stage the last one names.
    public static func takeStageTags(_ text: String) -> (text: String, status: TaskStatus?) {
        let ns = text as NSString
        let matches = stageTag.matches(in: text, range: NSRange(location: 0, length: ns.length))
        guard let last = matches.last else { return (text, nil) }
        let status = stageTags[ns.substring(with: last.range(at: 2)).lowercased()]
        let rest = stageTag.stringByReplacingMatches(in: text, range: NSRange(location: 0, length: ns.length), withTemplate: "$1")
            .replacingOccurrences(of: #"[ \t]{2,}"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
        return (rest, status)
    }
    private static let fence = try! NSRegularExpression(pattern: #"^\s*(`{3,}|~{3,})"#)

    // MARK: Priority

    /// Open tasks due within this many days count as urgent.
    public static let urgentWithinDays = 2

    /// From the due date: 3 overdue, 2 today, 1 within two days, 0 otherwise
    /// (and always 0 once done). Nothing marks urgency by hand.
    public static func urgency(_ task: LineTask, now: Date = Date.now) -> Int {
        guard let due = task.due, task.status != .done else { return 0 }
        let today = dateKey(now)
        if due < today { return 3 }
        if due == today { return 2 }
        let limit = Calendar.current.date(byAdding: .day, value: urgentWithinDays, to: Calendar.current.startOfDay(for: now)) ?? now
        return due <= dateKey(limit) ? 1 : 0
    }

    public static func isUrgent(_ task: LineTask, now: Date = Date.now) -> Bool { urgency(task, now: now) > 0 }

    // MARK: Dates

    public static func dateKey(_ date: Date = Date.now) -> String {
        let p = Calendar.current.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", p.year ?? 0, p.month ?? 1, p.day ?? 1)
    }

    /// Local start of day for a `YYYY-MM-DD` key.
    public static func date(fromKey key: String) -> Date? {
        let parts = key.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return Calendar.current.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    }

    private static let weekdays: [String: Int] = [
        "sun": 0, "sunday": 0, "mon": 1, "monday": 1, "tue": 2, "tues": 2, "tuesday": 2,
        "wed": 3, "wednesday": 3, "thu": 4, "thur": 4, "thurs": 4, "thursday": 4,
        "fri": 5, "friday": 5, "sat": 6, "saturday": 6,
    ]

    private static func calendarDate(_ y: Int, _ m: Int, _ d: Int) -> String? {
        guard (1900...2999).contains(y) else { return nil }
        let cal = Calendar.current
        guard let date = cal.date(from: DateComponents(year: y, month: m, day: d)) else { return nil }
        let p = cal.dateComponents([.year, .month, .day], from: date)
        return p.year == y && p.month == m && p.day == d ? dateKey(date) : nil
    }

    private static func ints(_ value: String, _ pattern: String) -> [Int]? {
        guard let regex = try? NSRegularExpression(pattern: pattern),
              let match = regex.firstMatch(in: value, range: NSRange(location: 0, length: (value as NSString).length)) else { return nil }
        return (1..<match.numberOfRanges).compactMap {
            let r = match.range(at: $0)
            return r.location == NSNotFound ? nil : Int((value as NSString).substring(with: r))
        }
    }

    /// `due:` grammar: `.some(key)` = a date, `.some(nil)` = cleared (`none`),
    /// nil = not a date (the token stays literal text).
    public static func resolveTaskDate(_ raw: String, now: Date = Date.now) -> String?? {
        let v = raw.lowercased()
        if ["none", "clear", "inbox"].contains(v) { return .some(nil) }
        let cal = Calendar.current
        let today = cal.startOfDay(for: now)
        func plus(_ days: Int) -> String?? { .some(dateKey(cal.date(byAdding: .day, value: days, to: today) ?? today)) }
        if v == "today" || v == "tod" { return plus(0) }
        if ["tomorrow", "tmr", "tom"].contains(v) { return plus(1) }
        if let weekday = weekdays[v] {
            return plus((weekday - (cal.component(.weekday, from: today) - 1) + 7) % 7)
        }
        if let p = ints(v, #"^\+?(\d{1,3})([dw])$"#), let n = p.first {
            return plus(n * (v.hasSuffix("w") ? 7 : 1))
        }
        if let p = ints(v, #"^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$"#), p.count == 3 {
            return calendarDate(p[0], p[1], p[2]).map { .some($0) }
        }
        let md = ints(v, #"^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?$"#) ?? ints(v, #"^(\d{2})(\d{2})(\d{2}|\d{4})?$"#)
        if let p = md, p.count == 3 {
            return calendarDate(p[2] < 100 ? 2000 + p[2] : p[2], p[0], p[1]).map { .some($0) }
        }
        if let p = md, p.count == 2 {
            let year = cal.component(.year, from: today)
            if let key = calendarDate(year, p[0], p[1]), key >= dateKey(today) { return .some(key) }
            return calendarDate(year + 1, p[0], p[1]).map { .some($0) }
        }
        return nil
    }

    private static let monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    private static let dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

    /// Friendly chip text: Today, Tomorrow, Yesterday, `Fri`, `Oct 2`, `Oct 2, 2027`.
    public static func dueLabel(_ due: String, now: Date = Date.now) -> String {
        guard let date = date(fromKey: due) else { return due }
        let cal = Calendar.current
        let days = cal.dateComponents([.day], from: cal.startOfDay(for: now), to: date).day ?? 0
        if days == 0 { return "Today" }
        if days == 1 { return "Tomorrow" }
        if days == -1 { return "Yesterday" }
        let p = cal.dateComponents([.year, .month, .day, .weekday], from: date)
        if days > 1, days < 7 { return dayNames[(p.weekday ?? 1) - 1] }
        let base = "\(monthNames[(p.month ?? 1) - 1]) \(p.day ?? 1)"
        return p.year == cal.component(.year, from: now) ? base : "\(base), \(p.year ?? 0)"
    }

    // MARK: Lines

    /// Visits every line outside fenced code.
    private static func visitLines(_ markdown: String, _ visit: (String, Int) -> String) -> String {
        var open: String?
        return markdown.components(separatedBy: "\n").enumerated().map { index, line in
            let ns = line as NSString
            if let match = fence.firstMatch(in: line, range: NSRange(location: 0, length: ns.length)) {
                let marker = ns.substring(with: match.range(at: 1))
                if let current = open {
                    if marker.first == current.first, marker.count >= current.count { open = nil }
                } else {
                    open = marker
                }
                return line
            }
            return open == nil ? visit(line, index) : line
        }.joined(separator: "\n")
    }

    private struct Match {
        let indent: String
        let status: TaskStatus
        let text: String
        var checked: Bool { status == .done }
    }

    private static func match(_ line: String) -> Match? {
        let ns = line as NSString
        guard let m = checkbox.firstMatch(in: line, range: NSRange(location: 0, length: ns.length)) else { return nil }
        let staged = takeStageTags(ns.substring(with: m.range(at: 3)))
        return Match(
            indent: ns.substring(with: m.range(at: 1)),
            status: staged.status ?? TaskStatus(mark: ns.substring(with: m.range(at: 2))),
            text: staged.text
        )
    }

    /// Rewrites every `due:` token in `text`; `transform` returns nil to keep it.
    private static func replaceDue(_ text: String, _ transform: (_ lead: String, _ raw: String) -> String?) -> String {
        let ns = text as NSString
        var out = ""
        var last = 0
        for m in dueToken.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
            out += ns.substring(with: NSRange(location: last, length: m.range.location - last))
            let lead = ns.substring(with: m.range(at: 1))
            out += transform(lead, ns.substring(with: m.range(at: 2))) ?? ns.substring(with: m.range)
            last = m.range.location + m.range.length
        }
        return out + ns.substring(from: last)
    }

    /// Canonical markers (`-[]` → `- [ ] `) and resolved dates (`due:fri` → `due:2026-10-09`).
    public static func normalize(_ markdown: String, now: Date = Date.now) -> String {
        visitLines(markdown) { line, _ in
            guard let m = match(line) else { return line }
            let text = replaceDue(m.text) { lead, raw in
                guard let date = resolveTaskDate(raw, now: now) else { return nil }
                return "\(lead)due:\(date ?? "none")"
            }
            return "\(m.indent)- [\(m.status.mark)] \(text)"
        }
    }

    public static func parse(_ markdown: String, now: Date = Date.now) -> [LineTask] {
        var tasks: [LineTask] = []
        _ = visitLines(markdown) { raw, line in
            guard let m = match(raw) else { return raw }
            var explicit: String??
            let dated = replaceDue(m.text) { lead, value in
                guard let date = resolveTaskDate(value, now: now) else { return nil }
                explicit = date
                return lead
            }.trimmingCharacters(in: .whitespaces)
            var importance = 0
            let ns = dated as NSString
            for bang in importanceMarks.matches(in: dated, range: NSRange(location: 0, length: ns.length)) {
                importance = max(importance, bang.range.length)
            }
            let text = importanceMarks.stringByReplacingMatches(in: dated, range: NSRange(location: 0, length: ns.length), withTemplate: "")
                .replacingOccurrences(of: #"\s{2,}"#, with: " ", options: .regularExpression)
                .trimmingCharacters(in: .whitespaces)
            let indent = m.indent.reduce(0) { $0 + ($1 == "\t" ? 2 : 1) } / 2
            tasks.append(LineTask(line: line, text: text, checked: m.checked, status: m.status, importance: importance,
                                  due: explicit ?? nil, explicitDue: explicit, indent: indent))
            return raw
        }
        let dated = tasks.compactMap { $0.explicitDue ?? nil }
        if tasks.filter({ ($0.explicitDue ?? nil) != nil }).count == 1, let only = dated.first {
            for i in tasks.indices where tasks[i].explicitDue == nil { tasks[i].due = only }
        }
        return tasks
    }

}
