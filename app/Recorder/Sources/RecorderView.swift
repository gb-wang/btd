import SwiftUI
import BtdKit

struct RecorderView: View {
    @Bindable var model: RecorderModel
    @State private var server = RecorderModel.bundledServer
    @State private var token = ""

    var body: some View {
        Form {
            Section {
                LabeledContent("Recording") {
                    Text(model.screen.enabled ? "On" : "Off").foregroundStyle(model.screen.enabled ? .primary : .secondary)
                }
                LabeledContent("Today") { Text(Duration.seconds(model.screen.todaySeconds).formatted(.units(allowed: [.hours, .minutes], width: .abbreviated))) }
                if let upload = model.screen.lastUpload { LabeledContent("Last upload") { Text("\(upload, style: .relative) ago") } }
            } footer: {
                Text("What is recorded is chosen on the web, in Settings › Projects & time › Mac recorder.").foregroundStyle(.secondary)
            }

            Section("Permissions") {
                LabeledContent("Accessibility") {
                    if model.screen.permissions.accessibilityGranted { Text("Allowed") }
                    else { Button("Open System Settings") { model.openAccessibilitySettings() } }
                }
                if !model.screen.permissions.deniedBrowsers.isEmpty {
                    LabeledContent("Websites") { Text("Denied by " + model.screen.permissions.deniedBrowsers.joined(separator: ", ")).foregroundStyle(.secondary) }
                }
                LabeledContent("Open at login") {
                    if model.loginItem == .enabled { Text("On") } else { Button("Open Login Items") { model.openLoginItemSettings() } }
                }
                Button("Check again") { model.screen.refreshPermissions() }
            }

            if let session = model.session, model.connected {
                Section("Server") {
                    LabeledContent("Account") { Text(model.accountName ?? session.account) }
                    LabeledContent("Server") { Text(ServerAddress.canonical(session.server)).textSelection(.enabled) }
                    if let synced = model.settingsSyncedAt { LabeledContent("Settings") { Text("Read \(synced, style: .relative) ago") } }
                    Button("Disconnect", role: .destructive) { model.disconnect() }
                }
            } else {
                Section {
                    TextField("Server", text: $server).textContentType(.URL)
                    SecureField("Recorder token", text: $token)
                    Button(model.connecting ? "Connecting…" : "Connect") { Task { await model.connect(server: server, token: token); token = "" } }
                        .disabled(model.connecting || token.isEmpty).keyboardShortcut(.defaultAction)
                } header: { Text("Connect") } footer: {
                    Text("Create a recorder token on the web in Settings › Projects & time › Mac recorder. Until then, activity is kept on this Mac.").foregroundStyle(.secondary)
                }
            }
            if let error = model.error ?? model.screen.error { Text(error).foregroundStyle(.red) }
        }
        .formStyle(.grouped)
        .fixedSize(horizontal: false, vertical: true)
    }
}
