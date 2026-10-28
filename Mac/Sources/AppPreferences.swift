import Foundation
import BtdKit

/// Preserve the recorder's existing storage and device identity across the
/// application identifier change. Only account and UI preferences need a handoff.
enum AppPreferences {
    static let productionServer = "https://btd.gbwang.me"
    static var isProduction: Bool {
        Bundle.main.object(forInfoDictionaryKey: "BTDEnvironment") as? String == "production"
    }

    static func migrate(into destination: UserDefaults, from legacy: UserDefaults) {
        guard !destination.bool(forKey: "productionPreferencesMigrated") else { return }
        for key in ["pomodoro", "captureShortcut"] where destination.object(forKey: key) == nil {
            if let value = legacy.object(forKey: key) { destination.set(value, forKey: key) }
        }
        if destination.data(forKey: "session") == nil,
           let saved = legacy.data(forKey: "session"),
           let session = try? BtdJSON.decoder().decode(BtdSession.self, from: saved),
           ServerAddress.canonical(session.server) == productionServer {
            destination.set(saved, forKey: "session")
        }
        destination.set(true, forKey: "productionPreferencesMigrated")
    }
}
