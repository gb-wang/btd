import Foundation
import AppKit
import ServiceManagement
import BtdKit

/// btd Recorder (docs/adr/0004-stable-recorder.md): records the front app and window,
/// uploads whole days and follows the settings chosen on the web. It keeps the full
/// app's bundle id, preferences, Keychain token and recording folder, so the macOS
/// grants and everything recorded so far carry over.
@Observable @MainActor final class RecorderModel {
    private(set) var session: BtdSession?
    private(set) var accountName: String?
    private(set) var screen: ScreenTimeModel
    private(set) var settingsSyncedAt: Date?
    private(set) var loginItem: SMAppService.Status = .notRegistered
    var error: String?
    var connecting = false

    @ObservationIgnored private let preferences: UserDefaults
    @ObservationIgnored private let directory: URL
    @ObservationIgnored private var api: BtdAPIClient?
    @ObservationIgnored private var syncTask: Task<Void, Never>?

    static var bundledServer: String {
        (Bundle.main.object(forInfoDictionaryKey: "BTDDefaultServerURL") as? String).flatMap { $0.isEmpty ? nil : $0 } ?? AppPreferences.productionServer
    }

    init(preferences: UserDefaults = .standard) {
        self.preferences = preferences
        directory = ProcessInfo.processInfo.environment["BTD_DATA_DIRECTORY"].map { URL(fileURLWithPath: $0) }
            ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("me.gbwang.btd")
        let saved = preferences.data(forKey: "session").flatMap { try? BtdJSON.decoder().decode(BtdSession.self, from: $0) }
        session = saved
        accountName = saved.flatMap { preferences.string(forKey: "accountName.\($0.key)") }
        api = saved.flatMap { session in TokenKeychain.token(for: session).map { BtdAPIClient(configuration: session, token: $0) } }
        // The folder follows the account, as in the full app; before sign-in it records locally.
        screen = ScreenTimeModel(directory: directory.appendingPathComponent(saved?.key ?? "local"), api: api, demo: false)
    }

    var connected: Bool { api != nil }

    func start() {
        screen.start()
        loginItem = SMAppService.mainApp.status
        // Only the installed production recorder opens at login; development builds are opened by hand.
        if loginItem == .notRegistered && AppPreferences.isProduction { try? SMAppService.mainApp.register(); loginItem = SMAppService.mainApp.status }
        syncTask?.cancel()
        syncTask = Task { [weak self] in
            while !Task.isCancelled {
                await self?.syncSettings()
                do { try await Task.sleep(for: .seconds(60)) } catch { return }
            }
        }
    }

    /// Reads what to record from the server. Offline, the last settings stay in force.
    func syncSettings() async {
        guard let api else { return }
        do {
            let server = try await api.recorderSettings()
            screen.settings = server.applied(to: screen.settings)
            if let recording = server.recording { screen.enabled = recording }
            screen.configure()
            settingsSyncedAt = .now; error = nil
        } catch BtdError.unauthorized {
            error = "The server no longer accepts this token. Connect again with a new recorder token."
        } catch is CancellationError {} catch {
            self.error = error.localizedDescription
        }
    }

    /// Connects with a token made on the web (Settings › Projects & time › Mac recorder).
    func connect(server: String, token: String) async {
        connecting = true; defer { connecting = false }
        do {
            let url = try ServerAddress.normalize(server)
            guard !AppPreferences.isProduction || ServerAddress.canonical(url) == AppPreferences.productionServer else {
                throw BtdError.rejected("This recorder connects to \(AppPreferences.productionServer).")
            }
            let bearer = token.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !bearer.isEmpty else { throw BtdError.unauthorized }
            let identity = try await BtdAPIClient(configuration: try BtdSession(server: url, account: "verifying"), token: bearer).account()
            let configuration = try BtdSession(server: url, account: String(identity.id))
            let client = BtdAPIClient(configuration: configuration, token: bearer)
            // Refuse a token that cannot read the recorder settings now, rather than fail every minute later.
            _ = try await client.recorderSettings()
            try TokenKeychain.save(bearer, for: configuration)
            preferences.set(try BtdJSON.encoder().encode(configuration), forKey: "session")
            preferences.set(identity.name, forKey: "accountName.\(configuration.key)")
            install(session: configuration, api: client, name: identity.name)
            await syncSettings()
        } catch BtdError.forbidden {
            error = "That token cannot read the recorder settings. Create a recorder token on the web."
        } catch { self.error = error.localizedDescription }
    }

    /// Stops uploading. What was recorded stays on this Mac.
    func disconnect() {
        if let session { try? TokenKeychain.remove(for: session) }
        preferences.removeObject(forKey: "session")
        install(session: nil, api: nil, name: nil)
    }

    private func install(session: BtdSession?, api: BtdAPIClient?, name: String?) {
        screen.stop()
        self.session = session; self.api = api; accountName = name; settingsSyncedAt = nil; error = nil
        screen = ScreenTimeModel(directory: directory.appendingPathComponent(session?.key ?? "local"), api: api, demo: false)
        screen.start()
    }

    func openAccessibilitySettings() {
        NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")!)
    }
    func openLoginItemSettings() { SMAppService.openSystemSettingsLoginItems() }
}
