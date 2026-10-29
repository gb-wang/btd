import Foundation

/// An explainable, local projection. Ranking never edits a task's importance or stage.
public enum DashboardFeed {
    public enum Group: String, CaseIterable, Sendable, Identifiable {
        case overdue = "Overdue", doing = "Doing", today = "Due today"
        case upcoming = "Next 7 days", important = "Important", olderOverdue = "Older overdue", revisit = "Worth a look", later = "Later"
        public var id: Self { self }
        public var required: Bool { self == .overdue || self == .olderOverdue || self == .doing || self == .today }
    }
    public struct Entry: Equatable, Sendable, Identifiable {
        public let task: BtdTask
        public let group: Group
        public let score: Int
        public let reasons: [String]
        public var id: String { task.id }
        public var explanation: String { reasons.joined(separator: ". ") }
    }
    public struct Section: Equatable, Sendable, Identifiable {
        public let group: Group
        public let entries: [Entry]
        public var id: Group { group }
    }
    public struct Result: Sendable {
        public let entries: [Entry]
        public let remaining: [Entry]
        public let ranked: [Entry]
        public var sections: [Section] { DashboardFeed.sections(entries) }
    }

    public static func sections(_ entries: [Entry]) -> [Section] {
        let grouped = Dictionary(grouping: entries, by: \.group)
        return Group.allCases.compactMap { group -> Section? in
            guard let values = grouped[group], !values.isEmpty else { return nil }
            return Section(group: group, entries: values)
        }.sorted { left, right in
            let a = left.entries.map(\.score).max() ?? 0, b = right.entries.map(\.score).max() ?? 0
            if a != b { return a > b }
            return Group.allCases.firstIndex(of: left.group)! < Group.allCases.firstIndex(of: right.group)!
        }
    }
    public static func rank(_ tasks: [BtdTask], openedAt: [String: Date] = [:], at now: Date = .now, calendar: Calendar = .current) -> [Entry] {
        let today = calendar.startOfDay(for: now)
        let todayKey = DayKey.string(for: today, calendar: calendar)
        let ranked = tasks.filter { $0.isActive && $0.stage != .done }.map { task -> Entry in
            let age = max(0, calendar.dateComponents([.day], from: calendar.startOfDay(for: task.recordedAt), to: today).day ?? 0)
            let days = task.due.flatMap { DayKey.date(from: $0, calendar: calendar) }
                .flatMap { calendar.dateComponents([.day], from: today, to: $0).day }
            let importance = min(3, max(0, task.importance))
            let ageBonus = min(2, age / 14)
            let ready = task.stage == .todo ? 1 : 0
            // Explicit opens count as attention. Sync updatedAt values do not.
            let opened = [openedAt[task.id], task.lastOpenedAt].compactMap { $0 }.filter { $0 <= now }.max()
            let captured = min(task.recordedAt, now)
            let dueDate = task.due.flatMap { DayKey.date(from: $0, calendar: calendar) }
            let attention = max(dueDate ?? captured, max(captured, opened ?? captured))
            let unattendedDays = max(0, calendar.dateComponents([.day], from: calendar.startOfDay(for: attention), to: today).day ?? 0)
            let group: Group
            let score: Int
            if let days, days < 0 {
                group = unattendedDays >= 7 ? .olderOverdue : .overdue
                let base = 90 + importance * 2 + (task.stage == .doing ? 1 : 0)
                let decay = pow(0.5, Double(max(0, unattendedDays - 3)) / 7)
                let floor = 12 + importance * 2 + (task.stage == .doing ? 1 : 0)
                score = max(floor, Int((Double(base) * decay).rounded()))
            } else if task.stage == .doing {
                group = .doing
                score = 80 + importance * 2 + (days == 0 ? 2 : 0) + min(1, ageBonus)
            } else if days == 0 {
                group = .today
                score = 70 + importance * 2 + ready + min(1, ageBonus)
            } else if let days, (1...7).contains(days) {
                group = .upcoming
                score = 50 + (7 - days) + importance * 3 + ready + min(1, ageBonus)
            } else if importance > 0 {
                group = .important
                score = 30 + importance * 4 + ready * 2 + ageBonus
            } else if days == nil {
                group = .revisit
                score = 10 + ready * 3 + min(5, age / 7)
            } else {
                group = .later; score = 5
            }
            var reasons: [String] = []
            if let days {
                if days < 0 { reasons.append("Overdue by \(-days) \(-days == 1 ? "day" : "days")") }
                else if days == 0 { reasons.append("Due today") }
                else { reasons.append("Due in \(days) \(days == 1 ? "day" : "days")") }
            }
            if task.stage == .doing { reasons.append("Already in progress") }
            else { reasons.append(task.stage.title) }
            if importance > 0 { reasons.append("Importance \(importance) of 3") }
            if age >= 7 { reasons.append("Captured \(age) days ago") }
            if let opened {
                let daysSinceOpen = max(0, calendar.dateComponents([.day], from: calendar.startOfDay(for: opened), to: today).day ?? 0)
                reasons.append(daysSinceOpen == 0 ? "Opened today" : "Opened \(daysSinceOpen) \(daysSinceOpen == 1 ? "day" : "days") ago")
            }
            if let days, days < 0 {
                if unattendedDays > 3 { reasons.append("Attention faded after \(unattendedDays) days; open the task to restore its priority") }
                else if opened != nil { reasons.append("Priority restored by opening this task") }
            }
            if group == .revisit { reasons.append("Undated work, rotated daily among equal priorities") }
            return Entry(task: task, group: group, score: min(100, score), reasons: reasons)
        }
        return ranked.sorted { left, right in
            if left.score != right.score { return left.score > right.score }
            if left.group != right.group {
                return Group.allCases.firstIndex(of: left.group)! < Group.allCases.firstIndex(of: right.group)!
            }
            if left.group == .revisit {
                let a = rotation(left.id, day: todayKey), b = rotation(right.id, day: todayKey)
                if a != b { return a < b }
            }
            if left.task.due != right.task.due { return (left.task.due ?? "9999-12-31") < (right.task.due ?? "9999-12-31") }
            if left.task.importance != right.task.importance { return left.task.importance > right.task.importance }
            if left.task.recordedAt != right.task.recordedAt { return left.task.recordedAt < right.task.recordedAt }
            return left.id < right.id
        }
    }
    public static func make(_ tasks: [BtdTask], openedAt: [String: Date] = [:], at now: Date = .now, calendar: Calendar = .current,
                            recommendationLimit: Int = 12) -> Result {
        let ranked = rank(tasks, openedAt: openedAt, at: now, calendar: calendar)
        let required = ranked.filter { $0.group.required }
        let candidates = ranked.filter { !$0.group.required && $0.group != .later }
        let limit = max(0, recommendationLimit)
        var selected = Set<String>()
        // Reserve space for three kinds of recommendation before filling spare slots.
        // Round robin also keeps small custom budgets diverse.
        let quotas: [(Group, Int)] = [(.upcoming, 6), (.important, 4), (.revisit, 2)]
        for round in 0..<6 {
            for (group, quota) in quotas where round < quota && selected.count < limit {
                let values = candidates.filter { $0.group == group }
                if values.indices.contains(round) { selected.insert(values[round].id) }
            }
        }
        for item in candidates where selected.count < limit { selected.insert(item.id) }
        let extra = candidates.filter { selected.contains($0.id) }
        return Result(entries: required + extra, remaining: candidates.filter { !selected.contains($0.id) }, ranked: ranked)
    }
    private static func rotation(_ id: String, day: String) -> UInt64 {
        // Stable across processes and input order; Swift's randomized Hasher is unsuitable.
        (day + "|" + id).utf8.reduce(UInt64(14695981039346656037)) { ($0 ^ UInt64($1)) &* 1099511628211 }
    }
}
