import Foundation
import Observation

@Observable @MainActor public final class WordsModel {
    public var result: WordsResult?
    public var error: String?
    @ObservationIgnored private var cache: [String: WordsResult]
    @ObservationIgnored private let api: BtdAPIClient?
    @ObservationIgnored private let file: URL
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var prefetching = false
    @ObservationIgnored private var lastPrefetch = Date.distantPast
    public init(directory: URL, api: BtdAPIClient?) {
        self.api = api; file = directory.appendingPathComponent("words.json")
        cache = (try? BtdJSON.decoder().decode([String: WordsResult].self, from: Data(contentsOf: file))) ?? [:]
    }
    public func load(range: String, scope: String, tag: String?) async {
        generation += 1; let request = generation, key = range + "|" + scope + "|" + (tag ?? "")
        result = cache[key]
        guard let api else { return }
        do {
            let value = try await api.words(range: range, scope: scope, tag: tag)
            guard request == generation else { return }
            cache[key] = value; result = value; error = nil
            try BtdJSON.encoder().encode(cache).write(to: file, options: .atomic)
        } catch { if request == generation { self.error = "Offline words: " + error.localizedDescription } }
    }
    public func prefetch() async {
        guard !prefetching, Date.now.timeIntervalSince(lastPrefetch) > 900, let api else { return }
        prefetching = true; defer { prefetching = false }
        do {
            for range in ["30d","90d","1y","all"] {
                for scope in ["open","done","all"] { cache[range+"|"+scope+"|"] = try await api.words(range: range, scope: scope) }
            }
            try BtdJSON.encoder().encode(cache).write(to: file, options: .atomic)
            lastPrefetch = .now
        } catch { /* Existing offline results remain usable. */ }
    }
    public func change(_ input: [String: JSONValue], range: String, scope: String, tag: String?) async {
        guard let api else { return }
        do {
            _ = try await api.updateWordSettings(input)
            cache = [:]; lastPrefetch = .distantPast
            await load(range: range, scope: scope, tag: tag); await prefetch()
        } catch { self.error = error.localizedDescription }
    }
}
