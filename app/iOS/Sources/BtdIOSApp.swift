import SwiftUI
import BtdKit
import BtdUI

@main struct BtdIOSApp: App {
    @State private var client: MobileClient
    @Environment(\.scenePhase) private var scenePhase
    init() {
        let preview: Bool
        #if DEBUG
        preview = CommandLine.arguments.contains("--demo")
        #else
        preview = false
        #endif
        let root = preview ? FileManager.default.temporaryDirectory.appendingPathComponent("btd-ios-demo")
            : FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("btd")
        _client = State(initialValue: MobileClient(directory: root, demo: preview ? IOSPreview.plane() : nil))
    }
    var body: some Scene {
        WindowGroup {
            MobileShell(client: client).tint(TaskColors.indigo)
                .task { client.start() }
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active { client.start() } else if phase == .background { client.suspend() }
                }
        }
    }
}
