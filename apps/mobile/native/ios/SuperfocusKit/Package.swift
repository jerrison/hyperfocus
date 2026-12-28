// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "SuperfocusKit",
    platforms: [.iOS(.v16), .macOS(.v13)],
    products: [
        .library(name: "SuperfocusKit", targets: ["SuperfocusKit"]),
        .executable(name: "SuperfocusKitChecks", targets: ["SuperfocusKitChecks"])
    ],
    targets: [
        .target(name: "SuperfocusKit"),
        .executableTarget(name: "SuperfocusKitChecks", dependencies: ["SuperfocusKit"])
    ]
)
