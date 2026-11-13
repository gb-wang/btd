import Foundation
import BtdKit

/// Command line options understood by the app.
///
/// `--url` names the btd server to use, for example
/// `--url=127.0.0.1:3000` or `--url=https://btd.gbwang.me`. A bare host or
/// address is accepted and the scheme is inferred: loopback gets HTTP, every
/// other host gets HTTPS.
///
/// The flag only says which server to talk to. It never signs in by itself and
/// never touches the recorder, its stored activity or its permission state.
///
/// A URL baked into the bundle at build time is the fallback for a launch
/// without arguments, such as one from Finder. An explicit `--url` always
/// wins over the baked value.
struct LaunchOptions {
    /// The server to use, already normalized.
    var server: URL?
    /// The raw text that failed to normalize, kept to explain the refusal.
    var invalidServer: String?
    /// Where the server came from, for the interface.
    var source: Source = .none

    enum Source: String {
        case none, argument, bundled
    }

    /// The key the install script uses to bake a default server into a bundle.
    static let bundledKey = "BTDDefaultServerURL"

    static func parse(_ arguments: [String] = CommandLine.arguments,
                      bundled: String? = Bundle.main.object(forInfoDictionaryKey: LaunchOptions.bundledKey) as? String,
                      production: Bool = AppPreferences.isProduction) -> LaunchOptions {
        let fromArgument = ServerAddress.argumentValue(for: "--url", in: arguments)
        let source: Source = fromArgument == nil ? .bundled : .argument
        let text = (fromArgument ?? bundled)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !text.isEmpty else { return LaunchOptions() }
        do {
            let server = try ServerAddress.normalize(text)
            guard !production || ServerAddress.canonical(server) == AppPreferences.productionServer else {
                return LaunchOptions(invalidServer: text, source: source)
            }
            return LaunchOptions(server: server, source: source)
        } catch {
            return LaunchOptions(invalidServer: text, source: source)
        }
    }

    /// True when this server is the one the saved session already uses.
    func matches(_ session: BtdSession) -> Bool {
        guard let server else { return false }
        return ServerAddress.same(server, session.server)
    }
}
