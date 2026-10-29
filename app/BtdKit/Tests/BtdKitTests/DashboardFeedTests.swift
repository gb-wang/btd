import Foundation
import Testing
@testable import BtdKit

@Suite struct DashboardFeedTests {
    private var calendar: Calendar {
        var value = Calendar(identifier: .gregorian)
        value.timeZone = TimeZone(identifier: "America/New_York")!
        return value
    }
    private var now: Date { calendar.date(from: DateComponents(year: 2026, month: 10, day: 28, hour: 12))! }
    private func task(_ name: String, stage: BtdStage = .todo, due: String? = nil, importance: Int = 0, age: Int = 0) -> BtdTask {
        var value = BtdTask(title: name, now: calendar.date(byAdding: .day, value: -age, to: now)!)
        value.stage = stage; value.due = due; value.importance = importance
        return value
    }
    @Test func requiredTasksAreNeverLimitedOrDuplicated() {
        let overdue = (0..<30).map { task("Late \($0)", stage: .doing, due: "2026-10-27") }
        let today = task("Today", due: "2026-10-28")
        let doing = task("Doing", stage: .doing)
        let result = DashboardFeed.make(overdue + [today, doing], at: now, calendar: calendar, recommendationLimit: 0)
        #expect(result.entries.count == 32)
        #expect(Set(result.entries.map(\.id)).count == 32)
        #expect(result.sections.map(\.group) == [.overdue, .doing, .today])
        #expect(result.entries.filter { $0.task.stage == .doing }.count == 31)
    }
    @Test func reservesImportantAndBacklogSpaceEvenWithManyUpcomingTasks() {
        let upcoming = (0..<30).map { task("Next \($0)", due: "2026-10-29") }
        let important = (0..<10).map { task("Important \($0)", stage: .backlog, importance: 2) }
        let revisit = (0..<8).map { task("Older \($0)", stage: .backlog, age: 30) }
        let result = DashboardFeed.make(upcoming + important + revisit, at: now, calendar: calendar)
        #expect(result.entries.count == 12)
        #expect(result.entries.filter { $0.group == .upcoming }.count == 6)
        #expect(result.entries.filter { $0.group == .important }.count == 4)
        #expect(result.entries.filter { $0.group == .revisit }.count == 2)
        #expect(result.remaining.count == 36)
        #expect(Set((result.entries + result.remaining).map(\.id)).count == 48)
    }
    @Test func excludesFinishedArchivedDeletedAndDefersOrdinaryFutureWork() {
        var archived = task("Archived"); archived.archivedAt = now
        var deleted = task("Deleted"); deleted.deletedAt = now
        let future = task("Later", due: "2026-12-01")
        let importantFuture = task("Important later", due: "2026-12-01", importance: 3)
        let values = [archived, deleted, task("Done", stage: .done), future, importantFuture]
        let feed = DashboardFeed.make(values, at: now, calendar: calendar)
        #expect(feed.entries.map(\.id) == [importantFuture.id])
        #expect(DashboardFeed.rank(values, at: now, calendar: calendar).count == 2)
    }
    @Test func scoresImportanceAndAgeAndBackfillsUnusedReservations() {
        let low = task("Low", due: "2026-10-28")
        let high = task("High", due: "2026-10-28", importance: 3)
        let old = task("Older", stage: .backlog, age: 60)
        let fresh = task("Fresh", stage: .backlog)
        let ranked = DashboardFeed.rank([low, high, fresh, old], at: now, calendar: calendar)
        #expect(ranked.map(\.id) == [high.id, low.id, old.id, fresh.id])
        #expect(ranked.allSatisfy { (0...100).contains($0.score) && !$0.explanation.isEmpty })
        let justUpcoming = (0..<20).map { task("Upcoming \($0)", due: "2026-11-04") }
        #expect(DashboardFeed.make(justUpcoming, at: now, calendar: calendar).entries.count == 12)
    }
    @Test func stableAcrossInputOrderAndUsesLocalCalendarAtMidnight() {
        let values = (0..<20).map { task("Undated \($0)", stage: .backlog, age: 35) }
        let first = DashboardFeed.make(values, at: now, calendar: calendar)
        let reversed = DashboardFeed.make(values.reversed(), at: now, calendar: calendar)
        #expect(first.entries.map(\.id) == reversed.entries.map(\.id))
        let late = calendar.date(from: DateComponents(year: 2026, month: 10, day: 28, hour: 23, minute: 59))!
        let due = task("Local date", due: "2026-10-28")
        #expect(DashboardFeed.rank([due], at: late, calendar: calendar).first?.group == .today)
        #expect(DashboardFeed.rank([due], at: late.addingTimeInterval(120), calendar: calendar).first?.group == .overdue)
    }
    @Test func overdueAttentionDecaysAndOpeningRestoresIt() throws {
        let weekOld = task("One week overdue", due: "2026-10-21", age: 60)
        let twoWeeksOld = task("Two weeks overdue", due: "2026-10-14", age: 60)
        let one = try #require(DashboardFeed.rank([weekOld], at: now, calendar: calendar).first)
        let two = try #require(DashboardFeed.rank([twoWeeksOld], at: now, calendar: calendar).first)
        #expect(one.score == 61)
        #expect(two.score == 30)
        #expect(one.group == .olderOverdue && two.group == .olderOverdue)
        let revived = try #require(DashboardFeed.rank([twoWeeksOld], openedAt: [twoWeeksOld.id: now], at: now, calendar: calendar).first)
        #expect(revived.score == 90 && revived.group == .overdue)
        #expect(revived.explanation.contains("Opened today"))
        #expect(revived.task == twoWeeksOld)
        let later = calendar.date(byAdding: .day, value: 10, to: now)!
        let fadedAgain = try #require(DashboardFeed.rank([twoWeeksOld], openedAt: [twoWeeksOld.id: now], at: later, calendar: calendar).first)
        #expect(fadedAgain.score == 45 && fadedAgain.group == .olderOverdue)
    }
    @Test func staleOverdueStaysVisibleWithoutDominatingCurrentWork() {
        let old = task("Old overdue", due: "2026-10-14", age: 60)
        let fresh = task("Fresh overdue", due: "2026-10-27", age: 60)
        let today = task("Today", due: "2026-10-28")
        let important = task("Important", importance: 3)
        let feed = DashboardFeed.make([old, fresh, today, important], at: now, calendar: calendar, recommendationLimit: 0)
        #expect(feed.entries.count == 3)
        #expect(feed.sections.map(\.group) == [.overdue, .today, .olderOverdue])
        let all = DashboardFeed.rank([old, today, important], at: now, calendar: calendar)
        #expect(all.map(\.id) == [today.id, important.id, old.id])
        let opened = DashboardFeed.make([old, today], openedAt: [old.id: now], at: now, calendar: calendar)
        #expect(opened.sections.first?.entries.first?.id == old.id)
    }
    @Test func syncTimestampsDoNotReviveTasksAndFutureOpensAreIgnored() throws {
        var old = task("Old task", due: "2026-10-01", age: 60)
        let before = DashboardFeed.rank([old], at: now, calendar: calendar).first?.score
        old.updatedAt = now
        #expect(DashboardFeed.rank([old], at: now, calendar: calendar).first?.score == before)
        let future = now.addingTimeInterval(3600)
        #expect(DashboardFeed.rank([old], openedAt: [old.id: future], at: now, calendar: calendar).first?.score == before)
        // A new capture with an old deadline is fresh attention too.
        old.recordedAt = now
        #expect(DashboardFeed.rank([old], at: now, calendar: calendar).first?.score == 90)
        let veryOld = task("Very old important task", due: "2020-01-01", importance: 3, age: 2400)
        #expect((DashboardFeed.rank([veryOld], at: now, calendar: calendar).first?.score ?? 0) >= 12)
    }

}
