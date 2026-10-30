import Foundation

public struct CaptureArrow: Equatable, Sendable {
    public enum Direction: String, Sendable { case subtaskOf = "subtask-of", parentOf = "parent-of" }
    public var direction: Direction
    public var query: String
}

public struct TaskCapture: Sendable {
    public var task: BtdTask
    public var arrow: CaptureArrow?
}

public enum TaskGrammar {
    static func matches(_ pattern: String, _ value: String) -> [[String]] {
        guard let re = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { return [] }
        let ns = value as NSString
        return re.matches(in: value, range: NSRange(location: 0, length: ns.length)).map { match in
            (0..<match.numberOfRanges).map { match.range(at: $0).location == NSNotFound ? "" : ns.substring(with: match.range(at: $0)) }
        }
    }
    public static func validDay(_ key: String) -> Bool {
        guard matches(#"^\d{4}-\d{2}-\d{2}$"#, key).count == 1,
              let date = LineTasks.date(fromKey: key) else { return false }
        return LineTasks.dateKey(date) == key
    }
    public static func arrow(_ text: String) -> (text: String, arrow: CaptureArrow?) {
        guard let m = matches(#"^(.*?\S)\s+(->|<-)\s+(.+)$"#, text).first else { return (text, nil) }
        return (m[1], CaptureArrow(direction: m[2] == "->" ? .subtaskOf : .parentOf, query: m[3].trimmingCharacters(in: .whitespaces)))
    }
    public static func capture(_ raw: String, at now: Date = .now, resolveArrow: Bool = true) throws -> TaskCapture {
        let parts = raw.components(separatedBy: "\n")
        let first = parts.first ?? ""
        let split = resolveArrow ? arrow(first) : (text: first, arrow: nil)
        // Recognize before legacy parsing strips importance marks: a number in the
        // title must never become part of a date, and leading !!today stays usable.
        var recognized = split.text
        let recognizedTokens = tokens(in: split.text, at: now)
        let schedulePunctuation = recognizedTokens.contains { token in
            token.kind == "due" && !matches(#"^[ \t]*[.;:]"#, (split.text as NSString).substring(from: NSMaxRange(token.range))).isEmpty
        }
        for token in recognizedTokens.reversed() where token.kind == "due" {
            recognized = (recognized as NSString).replacingCharacters(in: token.range, with: " \(token.source) ")
        }
        let hasMark = !matches(#"^\s*[-*+]\s*\[([ xX/?]?)\]"#, recognized).isEmpty
        let source = hasMark ? recognized : "- [?] " + recognized
        var text = source
        var rule: String?
        for match in matches(#"(?:^|\s)every:(\S+)"#, source) {
            if RepeatRule.parse(match[1], at: now) != nil {
                rule = match[1]
                text = text.replacingOccurrences(of: match[0], with: " ")
            }
        }
        guard let line = LineTasks.parse(text, now: now).first else { throw BtdError.invalidTask }
        var task = BtdTask(title: line.text, now: now)
        task.stage = BtdStage(legacy: line.status); task.importance = line.importance
        task.due = line.explicitDue ?? nil; task.repeat = rule
        task.notes = parts.dropFirst().joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        task.tags = Array(Set(matches(#"(?:^|\s)#([^\s#]+)"#, task.title).map { $0[1] })).sorted()
        task.title = task.title.replacingOccurrences(of: #"(?:^|\s)#[^\s#]+"#, with: " ", options: .regularExpression)
            .replacingOccurrences(of: #"[ \t]{2,}"#, with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        if schedulePunctuation {
            task.title = task.title.replacingOccurrences(of: #" +([.;:]+)(?=\s|$)"#, with: "$1", options: .regularExpression)
        }
        if task.stage == .done { task.finishedAt = now }
        return TaskCapture(task: try task.validated(), arrow: split.arrow)
    }
    public static func wouldCycle(child: String, parent: String, links: [(child: String, parent: String)]) -> Bool {
        if child == parent { return true }
        var seen = Set<String>(), stack = [parent]
        while let id = stack.popLast() {
            if id == child { return true }
            if seen.insert(id).inserted { stack += links.filter { $0.child == id }.map(\.parent) }
        }
        return false
    }
}

public struct RepeatRule: Equatable, Codable, Sendable {
    public var n: Int
    public var unit: String
    public var days: [Int] = []
    public var count: Int?
    public var until: String?
    private static let codes = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]
    private static let dayNames = ["sun": 0, "sunday": 0, "mon": 1, "monday": 1, "tue": 2, "tues": 2, "tuesday": 2,
                                   "wed": 3, "weds": 3, "wednesday": 3, "thu": 4, "thur": 4, "thurs": 4, "thursday": 4,
                                   "fri": 5, "friday": 5, "sat": 6, "saturday": 6]
    private static func sortDays(_ days: [Int]) -> [Int] { Set(days).sorted { ($0 + 6) % 7 < ($1 + 6) % 7 } }
    private static func dayList(_ raw: String) -> [Int]? {
        let parts = raw.split(separator: ",", omittingEmptySubsequences: false).map(String.init)
        let values = parts.compactMap { dayNames[$0] ?? ($0.hasSuffix("s") ? dayNames[String($0.dropLast())] : nil) }
        return values.count == parts.count && !values.isEmpty ? sortDays(values) : nil
    }
    public static func parse(_ raw: String, at now: Date = .now) -> Self? {
        let parts = raw.lowercased().split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard !parts.isEmpty, parts.count <= 2 else { return nil }
        let body = parts[0]
        let named: [String: (Int, String)] = ["day": (1,"d"), "daily": (1,"d"), "week": (1,"w"), "weekly": (1,"w"),
            "biweekly": (2,"w"), "month": (1,"m"), "monthly": (1,"m"), "year": (1,"y"), "yearly": (1,"y"), "annually": (1,"y")]
        var rule: Self
        if let value = named[body] { rule = Self(n: value.0, unit: value.1) }
        else if body == "weekday" || body == "weekdays" { rule = Self(n: 1, unit: "w", days: [1,2,3,4,5]) }
        else if body == "weekend" { rule = Self(n: 1, unit: "w", days: [6,0]) }
        else if body.hasPrefix("other-"), var inner = parse(String(body.dropFirst(6)), at: now), inner.n == 1 { inner.n = 2; rule = inner }
        else if let m = TaskGrammar.matches(#"^(\d{1,3})([dwmy])(?:-([a-z,]+))?$"#, body).first,
                let n = Int(m[1]), n >= 1 {
            rule = Self(n: n, unit: m[2])
            if !m[3].isEmpty {
                guard m[2] == "w", let days = dayList(m[3]) else { return nil }
                rule.days = days
            }
        } else if let days = dayList(body) { rule = Self(n: 1, unit: "w", days: days) }
        else { return nil }
        if parts.count == 2, !parts[1].isEmpty {
            if TaskGrammar.matches(#"^\d{1,4}$"#, parts[1]).count == 1, let count = Int(parts[1]), count >= 1 { rule.count = count }
            else if let resolved = LineTasks.resolveTaskDate(parts[1], now: now), let day = resolved { rule.until = day }
            else { return nil }
        }
        return rule
    }
    public var token: String {
        let suffix = unit == "w" && !days.isEmpty ? "-" + Self.sortDays(days).map { Self.codes[$0] }.joined(separator: ",") : ""
        let limit = count.map { "/\($0)" } ?? until.map { "/\($0)" } ?? ""
        return "\(n)\(unit)" + suffix + limit
    }
    public func next(after due: String) -> String? {
        guard let date = LineTasks.date(fromKey: due) else { return nil }
        let calendar = Calendar.current
        var next: Date?
        switch unit {
        case "d": next = calendar.date(byAdding: .day, value: n, to: date)
        case "m", "y": next = calendar.date(byAdding: .month, value: n * (unit == "y" ? 12 : 1), to: date)
        default:
            if days.isEmpty { next = calendar.date(byAdding: .day, value: n * 7, to: date) }
            else {
                let at = (calendar.component(.weekday, from: date) + 5) % 7
                let sorted = Self.sortDays(days).map { ($0 + 6) % 7 }
                let offset = sorted.first(where: { $0 > at }).map { $0 - at } ?? (7 * n - at + sorted[0])
                next = calendar.date(byAdding: .day, value: offset, to: date)
            }
        }
        return next.map(LineTasks.dateKey)
    }
    public func advance(after due: String) -> (due: String, rule: Self)? {
        guard count.map({ $0 > 1 }) ?? true, let next = next(after: due), until.map({ next <= $0 }) ?? true else { return nil }
        var rule = self
        if let count { rule.count = count - 1 }
        return (next, rule)
    }
}
