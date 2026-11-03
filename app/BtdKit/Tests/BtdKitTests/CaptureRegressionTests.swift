import Foundation
import Testing
@testable import BtdKit

struct CaptureRegressionTests {
    @Test func plainDateAndImportanceLeaveTheTitle() throws {
        let now = try #require(LineTasks.date(fromKey: "2026-10-27"))
        let task = try TaskGrammar.capture("Review section 25 !! today", at: now).task
        #expect(task.title == "Review section 25")
        #expect(task.due == "2026-10-27")
        #expect(task.importance == 2)
    }

    @Test func commonEnglishDatesMatchSharedScheduleSemantics() throws {
        let now = try #require(LineTasks.date(fromKey: "2026-10-27")) // Tuesday
        let cases: [(String, String)] = [
            ("today", "2026-10-27"), ("tonight", "2026-10-27"), ("tomorrow", "2026-10-28"),
            ("tmr", "2026-10-28"), ("tmrw", "2026-10-28"), ("Tmr", "2026-10-28"), ("fri", "2026-10-30"), ("by friday", "2026-10-30"),
            ("on sat", "2026-10-31"), ("next week", "2026-11-02"), ("next fri", "2026-11-06"),
            ("this friday", "2026-10-30"), ("weekend", "2026-10-31"), ("next weekend", "2026-11-07"),
            ("next month", "2026-11-01"), ("in 3 days", "2026-10-30"), ("in three days", "2026-10-30"),
            ("in 2w", "2026-11-10"), ("in a month", "2026-11-27"), ("in 2 years", "2028-10-27"),
            ("10/29", "2026-10-29"), ("9/27", "2027-09-27"), ("2026-10-29", "2026-10-29"),
            ("10.29.26", "2026-10-29"), ("oct 29", "2026-10-29"), ("29 october", "2026-10-29"),
            ("October 29th, 2027", "2027-10-29"), ("by Oct. 29", "2026-10-29"),
        ]
        for (phrase, day) in cases {
            let raw = "Synthetic review \(phrase)"
            let task = try TaskGrammar.capture(raw, at: now).task
            #expect(task.title == "Synthetic review", "\(raw)")
            #expect(task.due == day, "\(raw)")
            let due = try #require(TaskGrammar.tokens(in: raw, at: now).first { $0.kind == "due" })
            #expect(due.source == "due:\(day)")
            #expect((raw as NSString).substring(with: due.range) == phrase)
        }
    }

    @Test func marksAndDatesAreRecognizedBeforeStripping() throws {
        let now = try #require(LineTasks.date(fromKey: "2026-10-27"))
        for raw in ["Review section 25 !! today", "Review !! section 25 today", "!!today Review section 25", "Review section 25 today!!", "Review section 25 today !!"] {
            let task = try TaskGrammar.capture(raw, at: now).task
            #expect(task.title == "Review section 25")
            #expect(task.importance == 2)
            #expect(task.due == "2026-10-27")
            let tokens = TaskGrammar.tokens(in: raw, at: now)
            #expect(tokens.map(\.kind).sorted() == ["due", "importance"])
            #expect(tokens.first { $0.kind == "importance" }?.label == "Important")
            #expect(tokens.first { $0.kind == "due" }?.label == "Today")
            for pair in zip(tokens, tokens.dropFirst()) { #expect(NSMaxRange(pair.0.range) <= pair.1.range.location) }
        }
    }

    @Test func explicitDatesSuppressInferenceAndLastExplicitWins() throws {
        let now = try #require(LineTasks.date(fromKey: "2026-10-27"))
        for (raw, day) in [("Review today due:fri", Optional("2026-10-30")),
                           ("Review due:none today", nil), ("Review due:tomorrow today due:none", nil),
                           ("Review due:none today due:10/29", Optional("2026-10-29"))] {
            let task = try TaskGrammar.capture(raw, at: now).task
            #expect(task.title == "Review today")
            #expect(task.due == day)
            let tokens = TaskGrammar.tokens(in: raw, at: now)
            #expect(tokens.allSatisfy { (raw as NSString).substring(with: $0.range).hasPrefix("due:") })
        }
        let cleared = try #require(TaskGrammar.tokens(in: "Review due:none", at: now).first)
        #expect(cleared.source == "due:none")
        #expect(cleared.label == "No date")
        let mixed = try TaskGrammar.capture("Review today due:bad due:tomorrow", at: now).task
        #expect(mixed.title == "Review today due:bad")
        #expect(mixed.due == "2026-10-28")
    }

    @Test func invalidAmbiguousPartialAndTitleOnlyDatesStayText() throws {
        let now = try #require(LineTasks.date(fromKey: "2026-10-27"))
        for raw in ["today", "tomorrow", "next week", "- [?] today", "Review hi!", "Review != 3", "Review !!!!",
                    "Review due:2026-02-30", "Review due:garbage", "Review sun", "Review sat", "Review next",
                    "Review in 3", "Review in three", "Review by", "Review oct", "Review 25", "Review feb 30",
                    "Review today!", "Review in 3 days later", "Review every thursday", "Review every other friday"] {
            #expect(TaskGrammar.tokens(in: raw, at: now).isEmpty, "\(raw)")
            let task = try TaskGrammar.capture(raw, at: now).task
            #expect(task.title == (raw == "- [?] today" ? "today" : raw), "\(raw)")
            #expect(task.due == nil)
            #expect(task.importance == 0)
        }
        let task = try TaskGrammar.capture("Review due:bad today", at: now).task
        #expect(task.title == "Review due:bad")
        #expect(task.due == "2026-10-27")
    }

    @Test func utf16RangesFirstLineArrowsAndNotes() throws {
        let now = try #require(LineTasks.date(fromKey: "2026-10-27"))
        let raw = "🧪 Cafe\u{301} !! tomorrow -> Parent today !!!\nnotes due:fri !!"
        let tokens = TaskGrammar.tokens(in: raw, at: now)
        #expect(tokens.count == 2)
        #expect(tokens.map { (raw as NSString).substring(with: $0.range) } == ["!!", "tomorrow"])
        #expect(tokens[0].range.location == ("🧪 Cafe\u{301} " as NSString).length)
        let capture = try TaskGrammar.capture(raw, at: now)
        #expect(capture.task.title == "🧪 Cafe\u{301}")
        #expect(capture.task.due == "2026-10-28")
        #expect(capture.task.importance == 2)
        #expect(capture.arrow?.query == "Parent today !!!")
        #expect(capture.task.notes == "notes due:fri !!")
        #expect(TaskGrammar.tokens(in: "Review <- Parent due:fri !!\nTomorrow", at: now).isEmpty)
    }

    @Test func schedulePunctuationSurvivesRecognitionAndSerialization() throws {
        let now = try #require(LineTasks.date(fromKey: "2026-10-27"))
        let source = "Review today."
        let token = try #require(TaskGrammar.tokens(in: source, at: now).first)
        #expect((source as NSString).substring(with: token.range) == "today")
        for raw in [source, "Review due:2026-10-27 ."] {
            let task = try TaskGrammar.capture(raw, at: now).task
            #expect(task.title == "Review.")
            #expect(task.due == "2026-10-27")
        }
    }

    @Test func repeatsAndLegacyMarkdownRemainUnchanged() throws {
        let now = try #require(LineTasks.date(fromKey: "2026-10-27"))
        let raw = "Review !! today every:1w-fri/20 #school"
        let task = try TaskGrammar.capture(raw, at: now).task
        #expect(task.title == "Review")
        #expect(task.due == "2026-10-27")
        #expect(task.repeat == "1w-fri/20")
        #expect(task.tags == ["school"])
        #expect(TaskGrammar.tokens(in: raw, at: now).allSatisfy { $0.kind != "repeat" })
        let legacy = try #require(LineTasks.parse("- [ ] Review !! today", now: now).first)
        #expect(legacy.text == "Review today")
        #expect(legacy.due == nil)
        let invalid = try TaskGrammar.capture("Review every:invalid", at: now).task
        #expect(invalid.title == "Review every:invalid")
        #expect(invalid.repeat == nil)
        let explicitOnly = "Review every:1w-fri/20"
        #expect(TaskGrammar.tokens(in: explicitOnly, at: now).isEmpty)
        #expect(try TaskGrammar.capture(explicitOnly, at: now).task.repeat == "1w-fri/20")
    }
}
