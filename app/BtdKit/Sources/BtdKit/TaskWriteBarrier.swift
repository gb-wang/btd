import Foundation

/// A sync nudge is not an acknowledgement: SyncEngine.sync() may return while another run is busy.
/// Timer transitions use this barrier before starting work against locally edited task identities.
@MainActor public enum TaskWriteBarrier {
    public static func flush(store: TaskStore, sync: SyncEngine, timeout: TimeInterval = 60) async throws {
        let deadline = Date.now.addingTimeInterval(timeout)
        repeat {
            try Task.checkCancellation()
            await sync.sync()
            while sync.state == .syncing {
                guard Date.now < deadline else { throw BtdError.rejected("Task changes are still syncing. Retry before starting the next timer.") }
                try await Task.sleep(for: .milliseconds(100))
            }
            switch sync.state {
            case .synced:
                if try store.pendingCount == 0 { return }
            case .offline, .needsReauthentication, .blocked:
                throw BtdError.rejected("Task changes have not been acknowledged: \(sync.label). Reconnect and retry.")
            case .idle, .syncing: break
            }
            guard Date.now < deadline else { throw BtdError.rejected("Task changes are still syncing. Retry before starting the next timer.") }
            try await Task.sleep(for: .milliseconds(100))
        } while true
    }
}
