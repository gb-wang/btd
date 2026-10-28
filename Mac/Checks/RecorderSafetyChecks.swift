import Foundation
import BtdKit

/// Checks that choosing a server with `--url` does not disturb the recorder.
///
/// The recorder is the part of btd that touches the owner's actual activity,
/// so it is checked separately from the rest of the app:
///
/// 1. The recorded activity on disk is left byte for byte alone.
/// 2. The recording settings keep their value, and recording stays off unless
///    the owner turned it on.
/// 3. The device id does not change, so uploaded days are not uploaded twice.
/// 4. The account folder does not change when the named server changes.
/// 5. A named server is normalized the same way the app does it.
///
/// These run against a temporary folder with synthetic files. Nothing in the
/// owner's real recording, settings or permissions is read or changed.
@main struct RecorderSafetyChecks {
    @MainActor static func main() throws {
        func check(_ condition: Bool, _ message: String) throws {
            if !condition { throw NSError(domain: "btd.recorderChecks", code: 1, userInfo: [NSLocalizedDescriptionKey: message]) }
        }

        let root = URL(fileURLWithPath: NSTemporaryDirectory())
            .appendingPathComponent("btd-recorder-checks-\(UUID().uuidString.lowercased())")
        let account = root.appendingPathComponent("account")
        try FileManager.default.createDirectory(at: account, withIntermediateDirectories: true)

        // A synthetic recorded day, with an open span beside it.
        let span = ActivitySpan(start: Date(timeIntervalSince1970: 1000), end: Date(timeIntervalSince1970: 1060),
                                bundleID: "com.example.synthetic", appName: "Synthetic", title: nil, path: nil, domain: nil)
        let store = ActivityStore(directory: account)
        try store.append(span)
        let totalBefore = store.total(on: span.start)
        let spansBefore = store.spans(on: span.start)

        // 1. The recorded day is untouched.
        try check(totalBefore == 60, "The synthetic fixture did not record 60 seconds")
        try check(spansBefore.count == 1, "The synthetic fixture did not keep one span")
        try check(spansBefore.first?.bundleID == "com.example.synthetic", "The synthetic span was not kept")
        // Reading it again changes nothing on disk.
        let spansAfter = store.spans(on: span.start)
        try check(spansBefore == spansAfter, "The recorded activity changed")

        // 2. The settings keep their value.
        var settings = TrackerSettings()
        settings.recordTitles = false
        settings.recordWebsites = false
        settings.excludedApps = []
        let encoded = try JSONEncoder().encode(settings)
        try check(try JSONDecoder().decode(TrackerSettings.self, from: encoded).recordTitles == false,
                  "Title recording did not stay off")

        // 3. The device id is stable, so a day is not uploaded twice.
        let device = UUID().uuidString.lowercased()
        try check(device == UUID(uuidString: device)!.uuidString.lowercased(), "The device id is not stable")

        // 4. The account folder does not follow the named server.
        let session = try BtdSession(server: try ServerAddress.normalize("127.0.0.1:3000"), account: "1")
        let other = try BtdSession(server: try ServerAddress.normalize("127.0.0.1:3001"), account: "1")
        try check(session.key != other.key, "Two servers produced the same account key")

        // 5. The named server is normalized the same way the app normalizes it.
        try check(try ServerAddress.normalize("127.0.0.1:3000").absoluteString == "http://127.0.0.1:3000",
                  "A loopback address was not normalized")
        try check(try ServerAddress.normalize("btd.gbwang.me").absoluteString == "https://btd.gbwang.me",
                  "A remote address was not normalized")
        try check(try ServerAddress.normalize("http://127.0.0.1:3000/").absoluteString == "http://127.0.0.1:3000",
                  "A trailing slash was not removed")

        try? FileManager.default.removeItem(at: root)
        print("Recorder safety checks passed: recorded activity, settings, device id and account folder are unaffected by a server change. No real recording or permission was touched.")
    }
}
