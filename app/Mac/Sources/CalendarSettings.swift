import SwiftUI
import AppKit
import BtdKit
import BtdUI

struct CalendarSettingsPanel: View {
    @Bindable var model: AppModel
    @State private var google: GoogleCalendarStatus?
    @State private var working = false
    @State private var waiting: Task<Void, Never>?
    private var api: BtdAPIClient? { model.api }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            FloatingPanel(title: "Google Calendar") { googleRows }
        }
        .task { await refresh() }
        .onDisappear { waiting?.cancel() }
    }

    @ViewBuilder private var googleRows: some View {
        VStack(spacing: 0) {
            if api == nil {
                GlassNote(model.demo ? "Demo mode shows synthetic events." : "Sign in from Account to connect Google Calendar.").padding(16)
            } else if let google, !google.configured {
                GlassNote("This server has no Google OAuth client yet. Add its client ID and secret in btd on the web: Settings › Calendar.").padding(16)
            } else if let google, google.connected {
                GlassRow(label: google.email ?? "Connected", detail: google.syncedAt.map { "Synced \($0.formatted(date: .omitted, time: .shortened))" }) {
                    Button("Sync now") { act { try await $0.syncGoogle() } }.buttonStyle(.glass).tint(.clear).disabled(working)
                    Button("Disconnect", role: .destructive) { act { try await $0.disconnectGoogle() } }.buttonStyle(.glass).tint(.clear).disabled(working)
                }
                if let error = google.error {
                    GlassHairline()
                    Text(error).font(Typo.sn(12)).foregroundStyle(Priority.urgency(2) ?? .orange).padding(.horizontal, 16).padding(.vertical, 10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                ForEach(google.calendars) { calendar in
                    GlassHairline()
                    HStack(spacing: 10) {
                        Circle().fill(CalendarStyle.color(calendar.color)).frame(width: 8, height: 8)
                        Text(calendar.name).font(Typo.sn(13))
                        if calendar.primary { Text("Primary").font(Typo.sn(11)).foregroundStyle(Linear.quiet) }
                        Spacer()
                        Toggle(calendar.name, isOn: Binding(get: { calendar.enabled }, set: { value in act { try await $0.setGoogleCalendar(calendar.id, enabled: value) } }))
                            .labelsHidden().disabled(working)
                    }.padding(.horizontal, 16).frame(minHeight: 40)
                }
                GlassHairline()
                GlassNote("Events are read only. btd keeps one month back and three months ahead, refreshed every 15 minutes.")
                    .padding(.horizontal, 16).padding(.vertical, 10)
            } else if google != nil {
                GlassRow(label: "Not connected", detail: waiting != nil ? "Waiting for Google in your browser…" : nil) {
                    Button("Connect Google Calendar", action: connect).buttonStyle(.glassProminent).disabled(working)
                }
                GlassHairline()
                GlassNote("Google asks for read-only access. The server keeps the access, so the Mac and iPhone both show your events.")
                    .padding(.horizontal, 16).padding(.vertical, 10)
            } else {
                GlassNote("Checking the server…").padding(16)
            }
        }
    }

    private func refresh() async {
        guard let api else { return }
        google = try? await api.googleStatus()
    }
    private func act(_ change: @escaping (BtdAPIClient) async throws -> GoogleCalendarStatus) {
        guard let api else { return }
        working = true
        Task {
            defer { working = false }
            do { google = try await change(api) } catch { model.error = error.localizedDescription }
        }
    }
    /// Opens Google's consent page, then watches for the server to finish the connection.
    private func connect() {
        guard let api else { return }
        working = true
        Task {
            defer { working = false }
            do { NSWorkspace.shared.open(try await api.googleConnect()) } catch { model.error = error.localizedDescription; return }
            waiting?.cancel()
            waiting = Task {
                for _ in 0..<60 {
                    try? await Task.sleep(for: .seconds(3))
                    if Task.isCancelled { return }
                    if let status = try? await api.googleStatus(), status.connected { google = status; break }
                }
                waiting = nil
            }
        }
    }
}
