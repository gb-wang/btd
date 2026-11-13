// swift-tools-version: 6.2
import PackageDescription
let package = Package(
    name: "BtdKit",
    platforms: [.macOS(.v26), .iOS(.v26)],
    products: [.library(name: "BtdKit", targets: ["BtdKit"]), .library(name: "BtdUI", targets: ["BtdUI"])],
    dependencies: [.package(url: "https://github.com/groue/GRDB.swift.git", exact: "7.11.1")],
    targets: [
        .target(name: "BtdKit", dependencies: [.product(name: "GRDB", package: "GRDB.swift")],
                swiftSettings: [.enableUpcomingFeature("NonisolatedNonsendingByDefault")]),
        .target(name: "BtdUI", dependencies: ["BtdKit"]),
        .testTarget(name: "BtdKitTests", dependencies: ["BtdKit"], resources: [.copy("Fixtures")]),
    ]
)
