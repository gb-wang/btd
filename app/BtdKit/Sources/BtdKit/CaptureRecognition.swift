import Foundation

/// An atomic capture expression. Ranges address the original source's UTF-16 units,
/// not the friendly label. Callers decide when an expression is complete (space/blur).
public struct CaptureToken: Sendable {
    public var range: NSRange
    public var source: String
    public var label: String
    public var kind: String

    public init(range: NSRange, source: String, label: String, kind: String) {
        self.range = range; self.source = source; self.label = label; self.kind = kind
    }
}

extension TaskGrammar {
    /// First line, left of the capture arrow only. Valid explicit dates (including
    /// due:none) suppress inference entirely: English text is retained in that case.
    /// Repeat expressions are deliberately not converted by this API.
    public static func tokens(in text: String, at now: Date = .now) -> [CaptureToken] {
        let first = text.components(separatedBy: "\n").first ?? ""
        let left = arrow(first).text
        let ns = left as NSString
        let full = NSRange(location: 0, length: ns.length)
        var result: [CaptureToken] = []
        let due = try! NSRegularExpression(pattern: #"(?:^|\s)(due:(\S+))"#, options: .caseInsensitive)
        for m in due.matches(in: left, range: full) {
            guard let day = LineTasks.resolveTaskDate(ns.substring(with: m.range(at: 2)), now: now) else { continue }
            result.append(dateToken(range: m.range(at: 1), day: day, now: now))
        }
        for m in LineTasks.importanceMarks.matches(in: left, range: full) {
            guard !result.contains(where: { NSIntersectionRange($0.range, m.range).length > 0 }) else { continue }
            result.append(CaptureToken(range: m.range, source: String(repeating: "!", count: m.range.length),
                                       label: ["", "Low importance", "Important", "Very important"][m.range.length], kind: "importance"))
        }
        if !result.contains(where: { $0.kind == "due" }), let phrase = captureDate(in: left, now: now) {
            result.append(phrase)
        }
        return result.sorted { $0.range.location < $1.range.location }
    }

    private static func dateToken(range: NSRange, day: String?, now: Date) -> CaptureToken {
        CaptureToken(range: range, source: "due:\(day ?? "none")",
                     label: day.map { LineTasks.dueLabel($0, now: now) } ?? "No date", kind: "due")
    }

    private struct CaptureWord {
        var text: String
        var range: NSRange
    }

    private static func captureDate(in text: String, now: Date) -> CaptureToken? {
        let ns = text as NSString
        // Ignore the markdown checkbox as title content, without changing source offsets.
        let mark = try! NSRegularExpression(pattern: #"^\s*[-*+]\s*\[[ xX/?]?\]\s*"#)
        let start = mark.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)).map { NSMaxRange($0.range) } ?? 0
        let re = try! NSRegularExpression(pattern: #"[^\s,]+"#)
        var words: [CaptureWord] = []
        for m in re.matches(in: text, range: NSRange(location: start, length: ns.length - start)) {
            var at = m.range.location
            let end = NSMaxRange(m.range)
            let bangs = LineTasks.importanceMarks.matches(in: text, range: m.range)
            for bang in bangs {
                if bang.range.location > at {
                    let r = NSRange(location: at, length: bang.range.location - at)
                    words.append(CaptureWord(text: ns.substring(with: r), range: r))
                }
                words.append(CaptureWord(text: ns.substring(with: bang.range), range: bang.range))
                at = NSMaxRange(bang.range)
            }
            if at < end {
                let r = NSRange(location: at, length: end - at)
                words.append(CaptureWord(text: ns.substring(with: r), range: r))
            }
        }
        let trailing = #"^(#\S+|!{1,3}|due:\S+|every:\S+)$"#
        var tail = words.count
        while tail > 0 && !matches(trailing, words[tail - 1].text).isEmpty { tail -= 1 }
        guard tail > 1,
              !words.prefix(tail).contains(where: { $0.text.lowercased() == "every" }) else { return nil }
        func phrase(_ start: Int, _ end: Int) -> CaptureToken? {
            let lower = words[start..<end].map { $0.text.lowercased().replacingOccurrences(of: #"[.;:]+$"#, with: "", options: .regularExpression) }
            guard let day = captureDay(lower, now: now) else { return nil }
            var range = NSRange(location: words[start].range.location, length: NSMaxRange(words[end - 1].range) - words[start].range.location)
            let punctuation = try! NSRegularExpression(pattern: #"[.;:]+$"#)
            if let suffix = punctuation.firstMatch(in: ns.substring(with: range), range: NSRange(location: 0, length: range.length)) {
                range.length -= suffix.range.length
            }
            return dateToken(range: range, day: day, now: now)
        }
        for start in max(1, tail - 10)..<tail {
            if let found = phrase(start, tail) { return found }
        }
        if !matches(#"^!{1,3}$"#, words[0].text).isEmpty {
            for end in stride(from: min(tail, 11), through: 2, by: -1) {
                if let found = phrase(1, end) { return found }
            }
        }
        return nil
    }

    /// Date-only subset of shared taskSchedule.ts's readDate/readPhrase. No
    /// DateFormatter natural-language heuristics: partial expressions stay text.
    private static func captureDay(_ input: [String], now: Date) -> String? {
        var w = input
        let prefixed = ["due", "by", "on", "before"].contains(w.first ?? "")
        if prefixed { w.removeFirst() }
        guard let word = w.first else { return nil }
        let cal = Calendar.current
        let today = cal.startOfDay(for: now)
        func plus(_ n: Int) -> String? { cal.date(byAdding: .day, value: n, to: today).map(LineTasks.dateKey) }
        let days = ["sun": 0, "sunday": 0, "mon": 1, "monday": 1, "tue": 2, "tues": 2, "tuesday": 2,
                    "wed": 3, "weds": 3, "wednesday": 3, "thu": 4, "thur": 4, "thurs": 4, "thursday": 4,
                    "fri": 5, "friday": 5, "sat": 6, "saturday": 6]
        let weekday = cal.component(.weekday, from: today) - 1
        let monday = (weekday + 6) % 7
        if w.count == 1 {
            if ["today", "tonight"].contains(word) { return plus(0) }
            if ["tomorrow", "tmr", "tmrw", "tmw"].contains(word) { return plus(1) }
            if word == "weekend" { return plus((6 - weekday + 7) % 7) }
            if let day = days[word], prefixed || !["sun", "sat"].contains(word) { return plus((day - weekday + 7) % 7) }
            if !matches(#"^\d{1,4}[/.-]\d{1,2}(?:[/.-]\d{2,4})?$"#, word).isEmpty {
                return LineTasks.resolveTaskDate(word, now: now) ?? nil
            }
        }
        if w.count == 2 && ["this", "next"].contains(word) {
            let target = w[1]
            if target == "weekend" { return plus((6 - weekday + 7) % 7 + (word == "next" ? 7 : 0)) }
            if word == "next", target == "week" { return plus(7 - monday) }
            if word == "next", target == "month" {
                return cal.date(from: cal.dateComponents([.year, .month], from: cal.date(byAdding: .month, value: 1, to: today)!)).map(LineTasks.dateKey)
            }
            let singular = target.hasSuffix("s") ? String(target.dropLast()) : target
            if let day = days[target] ?? days[singular] { return plus(word == "this" ? (day - weekday + 7) % 7 : 7 - monday + (day + 6) % 7) }
        }
        let numbers = ["a": 1, "an": 1, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
                       "eleven": 11, "twelve": 12, "fifteen": 15, "twenty": 20, "thirty": 30, "first": 1, "second": 2, "third": 3, "fourth": 4, "fifth": 5, "other": 2]
        func number(_ s: String) -> Int? {
            if let m = matches(#"^(\d{1,3})(?:st|nd|rd|th)?$"#, s).first { return Int(m[1]) }
            return numbers[s]
        }
        if word == "in" {
            if w.count == 2, let m = matches(#"^(\d{1,3})([dw])$"#, w[1]).first, let n = Int(m[1]) { return plus(n * (m[2] == "w" ? 7 : 1)) }
            if w.count == 3, let n = number(w[1]), n > 0 {
                if ["day", "days"].contains(w[2]) { return plus(n) }
                if ["week", "weeks", "wk", "wks"].contains(w[2]) { return plus(7 * n) }
                if ["month", "months", "year", "years"].contains(w[2]) {
                    return cal.date(byAdding: .month, value: n * (w[2].hasPrefix("year") ? 12 : 1), to: today).map(LineTasks.dateKey)
                }
            }
        }
        let months = ["jan": 1, "january": 1, "feb": 2, "february": 2, "mar": 3, "march": 3, "apr": 4, "april": 4, "may": 5, "jun": 6, "june": 6,
                      "jul": 7, "july": 7, "aug": 8, "august": 8, "sep": 9, "sept": 9, "september": 9, "oct": 10, "october": 10, "nov": 11, "november": 11, "dec": 12, "december": 12]
        if (2...3).contains(w.count) {
            let month = months[word] ?? months[w[1]]
            let day = months[word] != nil ? number(w[1]) : (word.first?.isNumber == true ? number(word) : nil)
            if let month, let day, (1...31).contains(day) {
                if w.count == 3 {
                    guard !matches(#"^\d{4}$"#, w[2]).isEmpty else { return nil }
                    return LineTasks.resolveTaskDate("\(w[2])-\(month)-\(day)", now: now) ?? nil
                }
                return LineTasks.resolveTaskDate("\(month)/\(day)", now: now) ?? nil
            }
        }
        return nil
    }
}
