// swift-tools-version:6.0
// Release #15 (docs/plan/release-15-macos-app.md). Built from the terminal only (L1):
// `make mac-build`. OttCore has no AppKit so it is testable with `swift test`.
import PackageDescription

let package = Package(
    name: "OttChat",
    platforms: [.macOS(.v14)],
    products: [
        .executable(name: "OttApp", targets: ["OttApp"]),
        .executable(name: "SnapshotTool", targets: ["SnapshotTool"]),
    ],
    targets: [
        .target(name: "OttCore"),
        .executableTarget(name: "OttApp", dependencies: ["OttCore"]),
        .executableTarget(name: "SnapshotTool", dependencies: ["OttCore", "OttApp"]),
        .testTarget(name: "OttCoreTests", dependencies: ["OttCore"], resources: [.copy("Fixtures")]),
    ]
)
