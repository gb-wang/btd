import Foundation
import Testing
@testable import BtdKit

@MainActor struct ProbeTests {
    @Test func probeParity() throws {
        let now = try #require(LineTasks.date(fromKey: "2026-10-27"))
        let lines = [
            "Buy milk",
            "Pay bill due:tomorrow",
            "Pay bill due:soonish",
            "Call mom !!",
            "Call mom!!",
            "hi!",
            "Review notes #doing",
            "Read chapter #books #school/calc",
            "Water plants due:today every:3d",
            "Water plants due:today every:thu",
            "Water plants due:today every:banana",
            "Outline section 2 -> Draft essay outline",
            "Exam 2 prep <- Calc quiz 5",
            "Compare a->b in code",
            "Finish chap 6 by friday !! due:fri every:2w #school",
            "buy milk #42",
            "see #日本",
        ]
        for line in lines {
            let t = try TaskGrammar.capture(line, at: now).task
            print("SWIFT|\(line)|title=\(t.title)|stage=\(t.stage.rawValue)|imp=\(t.importance)|due=\(t.due ?? "nil")|repeat=\(t.repeat ?? "nil")|tags=\(t.tags.joined(separator: ","))")
        }
    }
}
