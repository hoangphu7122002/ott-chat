// swift-tools-version:6.0
// Release #15 (docs/plan/release-15-macos-app.md). Built from the terminal only (L1):
// `make mac-build`. The targets ARE the architecture boundaries of ADR-001 (see ARCHITECTURE.md):
// the compiler rejects an import that points the wrong way.
//
//   OttKernel       pure helpers                       depends on nothing
//   OttDomain       DTOs, entities, pure rules         OttKernel
//   OttApplication  use cases, stores, PORTS           OttDomain, OttKernel
//   OttPlatform     generic I/O (HTTP, Keychain)       OttKernel
//   OttAdapters     implements the ports               OttApplication, OttDomain, OttPlatform, OttKernel
//   OttApp          UI + composition root              everything it wires
import PackageDescription

let package = Package(
    name: "OttChat",
    platforms: [.macOS(.v14), .iOS(.v17)],
    products: [
        .executable(name: "OttApp", targets: ["OttApp"]),
        .executable(name: "SnapshotTool", targets: ["SnapshotTool"]),
    ],
    targets: [
        .target(name: "OttKernel"),
        .target(name: "OttDomain", dependencies: ["OttKernel"]),
        .target(name: "OttApplication", dependencies: ["OttDomain", "OttKernel"]),
        .target(name: "OttPlatform", dependencies: ["OttKernel"]),
        .target(name: "OttAdapters", dependencies: ["OttApplication", "OttDomain", "OttPlatform", "OttKernel"]),

        .executableTarget(
            name: "OttApp",
            dependencies: ["OttApplication", "OttDomain", "OttKernel", "OttAdapters", "OttPlatform"]
        ),
        .executableTarget(name: "SnapshotTool", dependencies: ["OttApplication", "OttDomain", "OttKernel", "OttApp"]),

        .testTarget(name: "OttDomainTests", dependencies: ["OttDomain", "OttKernel"], resources: [.copy("Fixtures")]),
        .testTarget(name: "OttApplicationTests", dependencies: ["OttApplication", "OttDomain", "OttKernel"]),
        .testTarget(
            name: "OttAdaptersTests",
            dependencies: ["OttAdapters", "OttApplication", "OttDomain", "OttKernel", "OttPlatform"],
            resources: [.copy("Fixtures")]
        ),
    ]
)
