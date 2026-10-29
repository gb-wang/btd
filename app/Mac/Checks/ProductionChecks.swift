import Foundation
import BtdKit

@main struct ProductionChecks {
    static func main() throws {
        func check(_ value: Bool, _ message: String) throws {
            if !value { throw NSError(domain: "btd.productionChecks", code: 1, userInfo: [NSLocalizedDescriptionKey: message]) }
        }
        let allowed = LaunchOptions.parse([], bundled: "https://btd.gbwang.me", production: true)
        try check(allowed.server?.absoluteString == AppPreferences.productionServer, "Production default is incorrect")
        for address in ["127.0.0.1:3000", "http://localhost:3000", "https://staging.example.test", "https://btd.gbwang.me/another"] {
            try check(LaunchOptions.parse(["btd", "--url", address], bundled: AppPreferences.productionServer, production: true).invalidServer != nil,
                      "Production accepted an unintended server")
        }
        try check(LaunchOptions.parse(["btd", "--url", "BTD.gbwang.me"], bundled: nil, production: true).server?.absoluteString == AppPreferences.productionServer,
                  "Production host normalization failed")
        try check(LaunchOptions.parse(["btd", "--url", "127.0.0.1:3000"], bundled: nil, production: false).server != nil,
                  "Explicit synthetic development tests must remain available")

        let prefix = "btd.synthetic.production-check.\(UUID().uuidString)"
        let oldName = prefix + ".legacy", newName = prefix + ".production"
        let legacy = UserDefaults(suiteName: oldName)!, destination = UserDefaults(suiteName: newName)!
        defer { legacy.removePersistentDomain(forName: oldName); destination.removePersistentDomain(forName: newName) }
        let fixture = Data("synthetic-clock".utf8)
        legacy.set(fixture, forKey: "pomodoro"); legacy.set(1, forKey: "captureShortcut")
        let development = try BtdSession(server: ServerAddress.normalize("127.0.0.1:3000"), account: "synthetic")
        let savedDevelopment = try BtdJSON.encoder().encode(development)
        legacy.set(savedDevelopment, forKey: "session")
        AppPreferences.migrate(into: destination, from: legacy)
        try check(destination.data(forKey: "session") == nil, "A development account leaked into production")
        try check(destination.data(forKey: "pomodoro") == fixture, "Timer settings were lost")
        try check(legacy.data(forKey: "session") == savedDevelopment, "Migration modified legacy state")

        destination.removePersistentDomain(forName: newName)
        let production = try BtdSession(server: ServerAddress.normalize(AppPreferences.productionServer), account: "synthetic")
        let savedProduction = try BtdJSON.encoder().encode(production)
        legacy.set(savedProduction, forKey: "session"); destination.set(2, forKey: "captureShortcut")
        AppPreferences.migrate(into: destination, from: legacy)
        try check(destination.data(forKey: "session") == savedProduction, "Existing production account was not retained")
        try check(destination.integer(forKey: "captureShortcut") == 2, "Existing production preferences were overwritten")
        legacy.set(Data("changed-synthetic-clock".utf8), forKey: "pomodoro")
        AppPreferences.migrate(into: destination, from: legacy)
        try check(destination.data(forKey: "pomodoro") == fixture, "Repeated migration overwrote production preferences")
        print("Production checks passed: pinned HTTPS server, refused development hosts, account isolation and one time preference handoff. Synthetic data only.")
    }
}
