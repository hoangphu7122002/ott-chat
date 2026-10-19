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
//   OttComposition  shared wiring (adapters -> stores) Application, Adapters, Platform, Kernel
//   OttApp          UI + composition root              everything it wires
//   OttAdminUI      admin views (SwiftUI, no wiring)   Application, Domain, Kernel
//   OttAdmin        admin app: composition root        Application, Kernel, Composition, AdminUI
import PackageDescription

let package = Package(
    name: "OttChat",
    platforms: [.macOS(.v14), .iOS(.v17)],
    products: [
        .executable(name: "OttApp", targets: ["OttApp"]),
        .executable(name: "SnapshotTool", targets: ["SnapshotTool"]),
        .executable(name: "OttAdmin", targets: ["OttAdmin"]),
        .executable(name: "AdminSnapshotTool", targets: ["AdminSnapshotTool"]),
    ],
    targets: [
        .target(name: "OttKernel"),
        .target(name: "OttDomain", dependencies: ["OttKernel"]),
        .target(name: "OttApplication", dependencies: ["OttDomain", "OttKernel"]),
        .target(name: "OttPlatform", dependencies: ["OttKernel"]),
        .target(name: "OttAdapters", dependencies: ["OttApplication", "OttDomain", "OttPlatform", "OttKernel"]),

        .target(
            name: "OttComposition",
            dependencies: ["OttApplication", "OttDomain", "OttKernel", "OttAdapters", "OttPlatform"]
        ),

        .executableTarget(
            name: "OttApp",
            dependencies: ["OttApplication", "OttDomain", "OttKernel", "OttAdapters", "OttPlatform", "OttComposition"]
        ),
        .target(name: "OttAdminUI", dependencies: ["OttApplication", "OttDomain", "OttKernel"]),
        .executableTarget(name: "OttAdmin", dependencies: ["OttApplication", "OttKernel", "OttComposition", "OttAdminUI"]),
        .executableTarget(name: "AdminSnapshotTool", dependencies: ["OttApplication", "OttDomain", "OttKernel", "OttAdminUI"]),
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
