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
}
