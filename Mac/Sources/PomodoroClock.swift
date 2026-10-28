import Foundation

/// A single deadline drives both timer surfaces, including after sleep.
nonisolated struct PomodoroClock: Codable {
    enum Phase: String, Codable, CaseIterable, Identifiable {
        case focus = "Focus", shortBreak = "Short break", longBreak = "Long break"
        var id: Self { self }
        var duration: TimeInterval {
            switch self { case .focus: 1500; case .shortBreak: 300; case .longBreak: 900 }
        }
    }
    var focusMinutes = 25
    var shortBreakMinutes = 5
    var longBreakMinutes = 15
    var duration: TimeInterval { TimeInterval((phase == .focus ? focusMinutes : phase == .shortBreak ? shortBreakMinutes : longBreakMinutes) * 60) }
    mutating func configure(focus: Int, shortBreak: Int, longBreak: Int) {
        focusMinutes = max(1, min(120, focus)); shortBreakMinutes = max(1, min(60, shortBreak)); longBreakMinutes = max(1, min(90, longBreak)); reset()
    }
    private(set) var phase: Phase = .focus
    private(set) var remaining: TimeInterval = 1500
    private(set) var deadline: Date?
    private(set) var completed = false
    private(set) var focusSessions = 0
    var running: Bool { deadline != nil }
    var nextPhase: Phase { phase == .focus ? (focusSessions.isMultiple(of: 4) ? .longBreak : .shortBreak) : .focus }
    func seconds(at now: Date) -> Int { Int(ceil(max(0, deadline.map { $0.timeIntervalSince(now) } ?? remaining))) }
    func display(at now: Date) -> String {
        let value = seconds(at: now)
        return String(format: "%02d:%02d", value / 60, value % 60)
    }
    mutating func toggle(at now: Date) {
        refresh(at: now)
        guard !completed else { return }
        if let deadline {
            remaining = max(0, deadline.timeIntervalSince(now)); self.deadline = nil
        } else { deadline = now.addingTimeInterval(remaining) }
    }
    mutating func refresh(at now: Date) {
        guard let deadline, now >= deadline else { return }
        self.deadline = nil; remaining = 0; completed = true
        if phase == .focus { focusSessions += 1 }
    }
    mutating func select(_ phase: Phase) {
        self.phase = phase; remaining = duration; deadline = nil; completed = false
    }
    mutating func reset() { select(phase) }
    mutating func startNext(at now: Date) { select(nextPhase); toggle(at: now) }
}
