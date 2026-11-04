import SwiftUI
import Charts
import BtdKit

struct MobileSettings: View {
    @Bindable var client: TaskClient
    var timer: ProjectTimerModel? = nil
    var projects: ProjectsModel? = nil
    @State private var server = "https://btd.gbwang.me"
    @State private var token = ""
    @State private var switching = false
    @State private var tokens: [BtdTokenInfo] = []
    private var webSettings: URL? {
        let base = client.session?.server ?? (try? ServerAddress.normalize(server))
        return base.flatMap { URL(string: "#settings", relativeTo: $0) }
    }
    var body: some View {
        List {
            Section {
                VStack(spacing: 8) {
                    Image(systemName: "person.crop.circle.fill").font(.system(size: 58)).foregroundStyle(.secondary)
                    Text(client.accountName ?? "Your btd account").font(.title2.weight(.semibold))
                    Text(client.demo ? "Synthetic preview" : client.session == nil ? "Signed out" : client.api == nil || client.sync?.state == .needsReauthentication ? "Sign in required" : "Signed in").foregroundStyle(.secondary)
                    if let session = client.session { Text(session.server.host() ?? "").font(.caption).foregroundStyle(.secondary) }
                }.frame(maxWidth: .infinity).padding(.vertical)
            }.listRowBackground(Color.clear)
            if !client.demo && (client.session == nil || client.api == nil || client.sync?.state == .needsReauthentication || switching) {
                Section {
                    TextField("Server", text: $server).textContentType(.URL).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled().accessibilityIdentifier("login.server")
                    SecureField("Access token (btd_…)", text: $token).textInputAutocapitalization(.never).autocorrectionDisabled().accessibilityIdentifier("login.token")
                    Button(client.signingIn ? "Signing in…" : "Sign in") {
                        Task {
                            await client.connect(server: server, token: token)
                            token = ""; if client.error == nil { switching = false }
                        }
                    }.disabled(client.demo || client.signingIn || server.isEmpty || token.isEmpty).accessibilityIdentifier("login.submit")
                    if let web = webSettings { Link("Create a token on the web", destination: web) }
                    if switching { Button("Cancel") { switching = false } }
                } header: { Text("Sign in") } footer: { Text("Sign in on the web, open Settings → Security & API and create an access token with the Mac or iPhone app preset, then paste it here. Tasks stay on this device and work offline.") }
            }
            if client.connected {
                Section("Sync") {
                    LabeledContent("Status", value: client.syncLabel)
                    LabeledContent("Queued changes", value: "\(client.pendingCount)")
                    Button("Sync now") { Task { await client.syncNow() } }.disabled(client.demo || client.sync == nil)
                }
                Section("Project timer") {
                    Text("One server-owned timer is shared across your devices, including while paused. Starting, pausing, stopping and editing sessions require a connection; timer changes are never queued offline.")
                        .font(.caption).foregroundStyle(.secondary)
                    Text("Leaving the app pauses the timer, and so does a lost connection, at the last confirmed heartbeat. Coming back within 30 minutes resumes it; after longer, choose whether to resume or stop. A pause of 8 hours stops the session where it began. Starting the same task again on the same day continues its session.")
                        .font(.caption).foregroundStyle(.secondary)
                    if timer != nil { NavigationLink(value: MobileTimerDestination.sessions) { Label("Work sessions", systemImage: "clock.arrow.circlepath") } }
                    Text("A task's work sessions count toward its project, together with matching Mac screen time, each minute once. General task edits still use the existing offline sync queue.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                if let projects {
                    Section("Projects") {
                        NavigationLink(value: MobileProjectsDestination.list) {
                            LabeledContent("Projects and rules", value: "\(projects.state.projects.count) · \(projects.state.rules.count) rules")
                        }
                        Text("View only here. Edit them on the Mac or the web.").font(.caption).foregroundStyle(.secondary)
                    }
                }
                if client.api != nil {
                    Section("Security & API") {
                        ForEach(tokens) { item in
                            HStack {
                                VStack(alignment: .leading) {
                                    Text((item.name ?? "Token \(item.preview)") + (item.current ? " · this iPhone" : ""))
                                    Text(item.expiresAt.map { "Expires " + $0.formatted(date: .abbreviated, time: .omitted) } ?? "Never expires").font(.caption).foregroundStyle(.secondary)
                                }
                                Spacer()
                                Button("Revoke", role: .destructive) { Task { await revoke(item) } }
                            }
                        }
                        if let web = webSettings { Link("Create tokens on the web", destination: web) }
                    }
                }
                if !client.demo {
                    Section("Account") {
                        Button("Switch account") { switching = true }
                        Button("Sign out", role: .destructive) { client.signOut() }
                        Text("Signing out keeps this account's offline data on this device.").font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            Section("About") {
                LabeledContent("btd", value: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "Development")
                Text("Tasks and Mac screen time. GPLv3. Derived work credits Blinko and bkemo.").font(.caption).foregroundStyle(.secondary)
            }
        }.task(id: "\(client.session?.key ?? "signedout")|\(client.api != nil)") {
            tokens = []
            server = client.session?.server.absoluteString ?? server
            #if DEBUG
            if CommandLine.arguments.contains("--ui-test"), let synthetic = Bundle.main.infoDictionary?["BTDSyntheticServerURL"] as? String, synthetic.hasPrefix("http://127.0.0.1:") { server = synthetic }
            #endif
            await loadTokens()
        }
    }
    private func loadTokens() async {
        guard let api = client.api else { return }
        do { tokens = try await api.tokens() } catch { client.error = error.localizedDescription }
    }
    private func revoke(_ token: BtdTokenInfo) async {
        do {
            try await client.api?.revokeToken(token.id)
            if token.current { client.signOut() } else { await loadTokens() }
        } catch { client.error = error.localizedDescription }
    }
}

struct MobileAnalytics: View {
    @Bindable var client: TaskClient
    var projects: ProjectsModel? = nil
    @State private var range = "30d"
    @State private var scope = "all"
    private var tasks: [BtdTask] { client.tasks.filter { $0.deletedAt == nil } }
    private var done: [BtdTask] { tasks.filter { $0.stage == .done } }
    private var completions: [TaskEvent] { let ids = Set(tasks.map(\.id)); return client.events.filter { $0.to == .done && ids.contains($0.taskId) } }
    var body: some View {
        List {
            Section("Tasks") {
                LabeledContent("Completed", value: "\(done.count) of \(tasks.count)")
                LabeledContent("Completion rate", value: "\(tasks.isEmpty ? 0 : done.count * 100 / tasks.count)%")
                let dated = done.filter { $0.due != nil && $0.finishedAt != nil }
                LabeledContent("On time", value: dated.isEmpty ? "No completed deadlines" : "\(dated.filter { DayKey.string(for: $0.finishedAt!) <= $0.due! }.count * 100 / dated.count)%")
                let durations = done.compactMap { task in task.finishedAt.map { max(0, $0.timeIntervalSince(task.recordedAt)) } }
                LabeledContent("Average time to done", value: durations.isEmpty ? "No completions" : "\(Int(durations.reduce(0, +) / Double(durations.count) / 3600))h")
            }
            if let projects, !projects.state.projects.isEmpty { MobileProjectAnalytics(projects: projects, tasks: client.tasks) }
            Section("Created and done · 14 days") {
                Chart {
                    ForEach(0..<14) { offset in
                        let date = Calendar.current.date(byAdding: .day, value: -offset, to: .now) ?? .now
                        let created = tasks.filter { Calendar.current.isDate($0.recordedAt, inSameDayAs: date) }.count
                        let finished = completions.filter { Calendar.current.isDate($0.at, inSameDayAs: date) }.count
                        BarMark(x: .value("Date", date, unit: .day), y: .value("Tasks", created)).foregroundStyle(by: .value("Type", "Created")).position(by: .value("Type", "Created"))
                        BarMark(x: .value("Date", date, unit: .day), y: .value("Tasks", finished)).foregroundStyle(by: .value("Type", "Done")).position(by: .value("Type", "Done"))
                    }
                }.frame(height: 200)
            }
            Section("By tag") {
                ForEach(Array(Set(tasks.flatMap(\.tags))).sorted(), id: \.self) { tag in
                    LabeledContent("#\(tag)", value: "\(done.filter { $0.tags.contains(tag) }.count) / \(tasks.filter { $0.tags.contains(tag) }.count)")
                }
            }
            Section("Words") {
                Picker("Period", selection: $range) { Text("30 days").tag("30d"); Text("90 days").tag("90d"); Text("Year").tag("1y"); Text("All").tag("all") }.pickerStyle(.segmented)
                Picker("Scope", selection: $scope) { Text("Open").tag("open"); Text("Done").tag("done"); Text("All").tag("all") }.pickerStyle(.segmented)
                if let words = client.words {
                    if let result = words.result {
                        ForEach(Array(result.terms.prefix(25))) { term in
                            HStack { Text(term.term); Spacer(); Text("\(term.lines)").foregroundStyle(.secondary) }
                        }
                        if !result.phrases.isEmpty { Text("Phrases").font(.headline); ForEach(Array(result.phrases.prefix(10))) { term in LabeledContent(term.term, value: "\(term.lines)") } }
                        Toggle("Include tags", isOn: Binding(get: { result.settings.includeTags }, set: { enabled in Task { await words.change(["includeTags": .bool(enabled)], range: range, scope: scope, tag: nil) } }))
                    } else { Text("No cached words yet").foregroundStyle(.secondary) }
                    if let error = words.error { Text(error).font(.caption).foregroundStyle(.secondary) }
                } else { Text(client.demo ? "Words are available after connecting your server." : "Sign in to load words.").foregroundStyle(.secondary) }
            }.task(id: "\(range)|\(scope)") { await client.words?.load(range: range, scope: scope, tag: nil) }
        }
    }
}
