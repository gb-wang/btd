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
