import SwiftUI
import BtdKit

@Observable @MainActor final class WordsModel {
    var result: WordsResult?
    var error: String?
    @ObservationIgnored private var cache: [String: WordsResult]
    @ObservationIgnored private let api: BtdAPIClient?
    @ObservationIgnored private let file: URL
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var prefetching = false
    @ObservationIgnored private var lastPrefetch = Date.distantPast
    init(directory: URL, api: BtdAPIClient?) {
        self.api = api; file = directory.appendingPathComponent("words.json")
        cache = (try? BtdJSON.decoder().decode([String: WordsResult].self, from: Data(contentsOf: file))) ?? [:]
    }
    func load(range: String, scope: String, tag: String?) async {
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
    func prefetch() async {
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
    func change(_ input: [String: JSONValue], range: String, scope: String, tag: String?) async {
        guard let api else { return }
        do {
            _ = try await api.updateWordSettings(input)
            cache = [:]; lastPrefetch = .distantPast
            await load(range: range, scope: scope, tag: tag); await prefetch()
        } catch { self.error = error.localizedDescription }
    }
}
struct WordsView: View {
    @Bindable var model: AppModel
    @State private var range = "30d"
    @State private var scope = "all"
    @State private var mergeFrom: String?
    @State private var mergeTo = ""
    var body: some View {
        if let words = model.words {
            FloatingPanel(title: "Words") {
                VStack(alignment: .leading, spacing: 16) {
                    HStack {
                        GlassSwitchBar(title: "Period", selection: $range, options: [
                            GlassSwitchOption(value: "30d", label: "30 days"),
                            GlassSwitchOption(value: "90d", label: "90 days"),
                            GlassSwitchOption(value: "1y", label: "Year"),
                            GlassSwitchOption(value: "all", label: "All"),
                        ])
                        GlassSwitchBar(title: "Scope", selection: $scope, options: [
                            GlassSwitchOption(value: "open", label: "Open"),
                            GlassSwitchOption(value: "done", label: "Done"),
                            GlassSwitchOption(value: "all", label: "All"),
                        ])
                    }
                    if let error = words.error { Text(error).foregroundStyle(Linear.silver) }
                    if let result = words.result {
                        HStack {
                            Text("\(result.lineCount) tasks · \(result.terms.count) terms · \(result.phrases.count) phrases").foregroundStyle(Linear.silver)
                            Spacer()
                            Toggle("Count tags", isOn: Binding(get: { result.settings.includeTags }, set: { value in Task { await words.change(["action":.string("includeTags"),"includeTags":.bool(value)],range:range,scope:scope,tag:model.tag) } }))
                        }
                        ForEach(result.terms) { term in
                            HStack {
                                Button(term.term) { model.search = term.term; model.page = .tasks }.buttonStyle(.plain)
                                Text("\(term.lines)").monospacedDigit().foregroundStyle(Linear.silver)
                                ProgressView(value: term.doneRate).frame(width: 100).help("\(term.done) done · \(term.doing) doing · \(term.open) open")
                                Spacer()
                                HStack(alignment: .bottom, spacing: 2) {
                                    ForEach(Array(term.weekly.enumerated()),id: \.offset) { item in Rectangle().fill(Linear.indigo.opacity(0.7)).frame(width: 5,height: max(2,Double(item.element)/Double(max(1,term.weekly.max() ?? 1))*24)) }
                                }.frame(height: 24)
                                Text(String(format:"%.1f×",term.trend)).foregroundStyle(Linear.silver)
                            }.contextMenu {
                                Button("Hide") { Task { await words.change(["action":.string("hide"),"from":.string(term.term)],range:range,scope:scope,tag:model.tag) } }
                                Button("Merge…") { mergeFrom = term.term; mergeTo = "" }
                            }
                        }
                        if !result.phrases.isEmpty { Text("Phrases").font(.headline); ForEach(result.phrases) { phrase in Text("\(phrase.term) · \(phrase.lines)").foregroundStyle(Linear.silver) } }
                        ForEach(result.suggestions) { suggestion in
                            Button("Merge \(suggestion.from) into \(suggestion.to)") { Task { await words.change(["action":.string("merge"),"from":.string(suggestion.from),"to":.string(suggestion.to)],range:range,scope:scope,tag:model.tag) } }
                        }
                        if !result.settings.stopWords.isEmpty {
                            DisclosureGroup("Hidden terms") { ForEach(result.settings.stopWords,id: \.self) { term in Button("Show \(term)") { Task { await words.change(["action":.string("unhide"),"from":.string(term)],range:range,scope:scope,tag:model.tag) } } } }
                        }
                    } else { Text("Words become available after the first sync.").foregroundStyle(Linear.silver) }
                }.padding(16)
            }
            .task(id:range+scope+(model.tag ?? "")) { await words.load(range:range,scope:scope,tag:model.tag) }
            .sheet(isPresented:Binding(get:{ mergeFrom != nil },set:{ if !$0 { mergeFrom = nil } })) {
                VStack(alignment:.leading,spacing:16) {
                    Text("Merge \(mergeFrom ?? "")")
                    TextField("Canonical word",text:$mergeTo)
                    HStack { Button("Cancel") { mergeFrom = nil }; Button("Merge") { let from = mergeFrom ?? ""; mergeFrom = nil; Task { await words.change(["action":.string("merge"),"from":.string(from),"to":.string(mergeTo)],range:range,scope:scope,tag:model.tag) } }.disabled(mergeTo.trimmingCharacters(in:.whitespaces).isEmpty) }
                }.padding(24).frame(width:400)
            }
        } else { FloatingPanel(title:"Words") { Text("Sign in to load word analytics.").padding(16) } }
    }
}
