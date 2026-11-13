import AppKit
import BtdKit

/// Exercises real model paths against synthetic spans and a deliberately slow HTTP adapter.
nonisolated private final class SlowScreenProtocol: URLProtocol, @unchecked Sendable {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        DispatchQueue.global().asyncAfter(deadline: .now() + 1) { [self] in
            let data = Data((request.url!.path.hasSuffix("overview") ? "{\"days\":[]}" : "{\"date\":\"2026-10-28\",\"spans\":[]}").utf8)
            client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        }
    }
    override func stopLoading() {}
}

@main struct ResponsivenessChecks {
    @MainActor static func main() async throws {
        setbuf(stdout, nil)
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("btd-responsive-\(UUID())")
        defer { try? FileManager.default.removeItem(at: directory) }
        let activity = ActivityStore(directory: directory.appendingPathComponent("ScreenTime"))
        let today = Calendar.current.startOfDay(for: .now)
        // One busy day at the recorder's two second cadence.
        for index in 0..<5000 {
            let start = today.addingTimeInterval(Double(index * 2))
            try activity.append(ActivitySpan(start: start, end: start.addingTimeInterval(2), bundleID: "synthetic.editor", appName: "Synthetic Editor"))
        }
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [SlowScreenProtocol.self]
        let account = try BtdSession(server: URL(string: "http://127.0.0.1:1")!, account: "synthetic")
        let api = BtdAPIClient(configuration: account, token: "synthetic", session: URLSession(configuration: config))
        let benchStart = ContinuousClock.now
        let bench = ScreenDay.local(date: today, spans: activity.spans(on: today))
        print("Day aggregation benchmark: \(benchStart.duration(to: .now)); total \(bench.summary?.total ?? 0)")
        let suite = "btd.synthetic.responsiveness.\(UUID())"
        let preferences = UserDefaults(suiteName: suite)!
        defer { preferences.removePersistentDomain(forName: suite) }
        let model = ScreenTimeModel(directory: directory, api: api, demo: false, preferencesOverride: preferences)
        let clock = ContinuousClock()
        let start = clock.now
        model.updateTotal()
        let refreshCost = start.duration(to: clock.now)
        print("Main actor total refresh: \(refreshCost)")
        guard refreshCost < .milliseconds(10) else { throw BtdError.rejected("Timer tick blocks the UI reading recordings") }
        let localStart = clock.now
        let loading = Task { await model.load(date: today, days: 1) }
        for _ in 0..<80 {
            if (model.day?.summary?.total ?? 0) >= 10000 { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        print("Local snapshot wait: \(localStart.duration(to: clock.now))")
        let visibleBeforeNetwork = (model.day?.summary?.total ?? 0) >= 10000
        print("Local day visible while HTTP is pending: \(visibleBeforeNetwork); actual total \(model.day?.summary?.total ?? -1)")
        await loading.value
        guard (model.day?.summary?.total ?? 0) >= 10000 else { throw BtdError.rejected("Stale HTTP response replaced local recordings") }
        guard visibleBeforeNetwork else { throw BtdError.rejected("Screen time waits for the network before showing local recordings") }
        guard start.duration(to: clock.now) < .seconds(3) else { throw BtdError.rejected("Cancelled screen load did not finish promptly") }
        model.stop()
        print("Responsiveness checks passed. Synthetic data only.")
    }
}
