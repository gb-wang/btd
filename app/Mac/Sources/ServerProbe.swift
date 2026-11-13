import Foundation
import BtdKit

/// Resolves the server address from the command line and reports it.
///
/// This runs before the app opens a window, so it works in any build and can
/// be used to check an installed bundle's baked in default:
///
///     btd --print-server
///     btd --url 127.0.0.1:3000 --print-server
enum ServerProbe {
    static func build() -> Never {
        let bundle = Bundle.main
        let value: [String: Any] = [
            "bundleIdentifier": bundle.bundleIdentifier ?? "",
            "bundleName": bundle.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "",
            "version": bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "",
            "buildNumber": bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "",
            "revision": bundle.object(forInfoDictionaryKey: "BTDGitRevision") as? String ?? "",
            "configuration": bundle.object(forInfoDictionaryKey: "BTDBuildConfiguration") as? String ?? "",
            "environment": bundle.object(forInfoDictionaryKey: "BTDEnvironment") as? String ?? "",
            "server": bundle.object(forInfoDictionaryKey: LaunchOptions.bundledKey) as? String ?? "",
            "trackerIncluded": true,
        ]
        if let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]),
           let text = String(data: data, encoding: .utf8) { print(text); exit(0) }
        exit(1)
    }
    static func run() -> Never {
        let options = LaunchOptions.parse()
        if let invalid = options.invalidServer {
            FileHandle.standardError.write(Data(("That server address cannot be used: \(invalid)\n").utf8))
            exit(2)
        }
        guard let server = options.server else {
            print("no server")
            exit(0)
        }
        print(ServerAddress.canonical(server))
        exit(0)
    }
}
