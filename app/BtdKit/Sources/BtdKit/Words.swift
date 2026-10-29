import Foundation

public struct WordStat: Codable, Sendable, Identifiable {
    public var id: String { term }
    public var term: String
    public var forms: [String]
    public var lines: Int
    public var done: Int
    public var open: Int
    public var doing: Int
    public var overdue: Int
    public var doneRate: Double
    public var weekly: [Int]
    public var recent: Int
    public var previous: Int
    public var trend: Double
}
public struct WordSettings: Codable, Sendable {
    public var stopWords: [String]
    public var aliases: [String: String]
    public var distinct: [String]
    public var includeTags: Bool
}
public struct WordSuggestion: Codable, Sendable, Identifiable {
    public var id: String { from + "|" + to }
    public var from: String
    public var to: String
}
public struct WordsResult: Codable, Sendable {
    public var terms: [WordStat]
    public var phrases: [WordStat]
    public var lineCount: Int
    public var suggestions: [WordSuggestion]
    public var settings: WordSettings
    public var today: String
    public var generatedAt: String
}
