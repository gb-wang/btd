import SwiftUI
import BtdKit

struct MobileSettings: View {
    @Bindable var client: MobileClient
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
                    Text(client.demo ? "Synthetic preview" : client.session == nil ? "Signed out" : client.api == nil || (client.plane?.error == BtdError.unauthorized.localizedDescription) ? "Sign in required" : "Signed in").foregroundStyle(.secondary)
                    if let session = client.session { Text(session.server.host() ?? "").font(.caption).foregroundStyle(.secondary) }
                }.frame(maxWidth: .infinity).padding(.vertical)
            }.listRowBackground(Color.clear)
            if !client.demo && (client.session == nil || client.api == nil || (client.plane?.error == BtdError.unauthorized.localizedDescription) || switching) {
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
                } header: { Text("Sign in") } footer: { Text("Sign in on the web, open Settings → Security & API and create an access token with the Mac or iPhone app preset, then paste it here.") }
            }
            if client.connected {
                Section("Plane") {
                    LabeledContent("Status", value: client.syncLabel)
                    if let plane = client.plane { ForEach(plane.projects) { project in LabeledContent(project.name, value: "\(plane.items.count { $0.projectId == project.id }) open") } }
                    Button("Refresh now") { Task { await client.syncNow() } }.disabled(client.demo || client.api == nil)
                    Text("The server holds the Plane connection. Connect it and choose projects on the web, in Settings › Plane. Changes go straight to Plane and need a connection.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                Section("Project timer") {
                    Text("One server-owned timer is shared across your devices, including while paused. Starting, pausing, stopping and editing sessions require a connection; timer changes are never queued offline.")
                        .font(.caption).foregroundStyle(.secondary)
                    Text("Leaving the app pauses the timer, and so does a lost connection, at the last confirmed heartbeat. Coming back within 30 minutes resumes it; after longer, choose whether to resume or stop. A pause of 8 hours stops the session where it began. Starting the same task again on the same day continues its session.")
                        .font(.caption).foregroundStyle(.secondary)
                    if timer != nil { NavigationLink(value: MobileTimerDestination.sessions) { Label("Work sessions", systemImage: "clock.arrow.circlepath") } }
                    Text("Work sessions count toward their project, together with matching Mac screen time, each minute once.")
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
                        Text("Signing out keeps this account's cached copy on this device.").font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            Section("About") {
                LabeledContent("btd", value: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "Development")
                Text("Calendar, Plane work items and Mac screen time. GPLv3. Derived work credits Blinko and bkemo.").font(.caption).foregroundStyle(.secondary)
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
