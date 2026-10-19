import Foundation
import Testing

/// ADR-001's five rules, checked against the source tree. Target dependencies in Package.swift
/// already make most of these a compile error; this test also catches the one rule the compiler
/// cannot see (rule 3, inside the single OttAdapters target) and the convention that only
/// Composition/ may import adapters.
@Suite struct ArchitectureTests {
    private static let sources = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .appendingPathComponent("Sources")

    private func swiftFiles(_ subpath: String) throws -> [URL] {
        let root = Self.sources.appendingPathComponent(subpath)
        let enumerator = try #require(FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil))
        return enumerator.compactMap { $0 as? URL }.filter { $0.pathExtension == "swift" }
    }

    private func imports(_ file: URL) throws -> Set<String> {
        Self.importedModules(in: try String(contentsOf: file, encoding: .utf8))
    }

    /// Every module a source text imports, whatever the attributes (`@testable`, `@_exported`,
    /// `@preconcurrency`...) or access level (`public import`, SE-0409) in front of `import`.
    static func importedModules(in text: String) -> Set<String> {
        let kinds = "(?:(?:struct|class|enum|protocol|func|var|let|typealias)\\s+)?"
        let pattern = try! NSRegularExpression(
            pattern: #"^\s*(?:@\w+\s+)*(?:public|package|internal|fileprivate|private)?\s*import\s+"# + kinds + #"(\w+)"#,
            options: .anchorsMatchLines
        )
        let range = NSRange(text.startIndex..., in: text)
        return Set(pattern.matches(in: text, range: range).compactMap { match in
            Range(match.range(at: 1), in: text).map { String(text[$0]) }
        })
    }

    private func assertImports(_ subpath: String, allowed: Set<String>, rule: String) throws {
        let files = try swiftFiles(subpath)
        #expect(!files.isEmpty, "no sources found under \(subpath)")
        for file in files {
            let extra = try imports(file).subtracting(allowed)
            #expect(extra.isEmpty, "\(rule): \(file.lastPathComponent) imports \(extra.sorted())")
        }
    }

    @Test func kernelImportsOnlyFoundation() throws {
        try assertImports("OttKernel", allowed: ["Foundation"], rule: "kernel is pure")
    }

    @Test func rule1_domainImportsOnlyFoundationAndKernel() throws {
        try assertImports("OttDomain", allowed: ["Foundation", "OttKernel"], rule: "rule 1")
    }

    @Test func rules2and5_applicationNeverImportsAdaptersOrPlatform() throws {
        try assertImports("OttApplication", allowed: ["Foundation", "Observation", "OttDomain", "OttKernel"], rule: "rules 2 and 5")
    }

    @Test func platformKnowsNothingOfTheApp() throws {
        try assertImports("OttPlatform", allowed: ["Foundation", "Security", "CoreGraphics", "ImageIO", "AVFoundation", "OttKernel"], rule: "platform is generic")
    }

    /// Rule 3. Each adapter below is one unit (the API client spans its feature extensions). A path
    /// is a directory prefix (`API/`) or one file. Every file under OttAdapters must belong to
    /// exactly one unit, so a new adapter cannot slip past the check: register it here.
    static let adapterUnits: [String: [String]] = [
        "APIClient": ["API/", "Chat/", "People/", "Admin/"],
        "SupabaseAuthAdapter": ["Auth/SupabaseAuthAdapter.swift"],
        "KeychainTokenStore": ["Auth/KeychainTokenStore.swift"],
        "InMemoryTokenStore": ["Auth/InMemoryTokenStore.swift"],
        // M2 (release #15): realtime, cache, system signals.
        "SQLiteCacheAdapter": ["Cache/SQLiteCacheAdapter.swift"],
        "URLSessionRealtimeAdapter": ["Realtime/URLSessionRealtimeAdapter.swift"],
        "SystemSignalsAdapter": ["System/SystemSignalsAdapter.swift"],
        // M4: the media family is one unit; MediaWiring assembles it.
        "S3MediaTransfer": ["Media/"],
        // M5: shell adapters.
        "UserNotificationsAdapter": ["Notifications/UserNotificationsAdapter.swift"],
        "DockBadgeAdapter": ["Notifications/DockBadgeAdapter.swift"],
        "ActivationObserver": ["Shell/ActivationObserver.swift"],
        "CarbonHotkeyAdapter": ["Shell/CarbonHotkeyAdapter.swift"],
        "SMLoginItemAdapter": ["Shell/SMLoginItemAdapter.swift"],
    ]

    /// Files (paths relative to OttAdapters) that no unit claims.
    static func unclaimed(_ files: [String], units: [String: [String]]) -> [String] {
        let claims = units.values.flatMap { $0 }
        return files.filter { file in !claims.contains { file.hasPrefix($0) } }.sorted()
    }

    /// The unit that owns `file`, nil when none does.
    static func unit(of file: String, units: [String: [String]]) -> String? {
        units.first { $0.value.contains { file.hasPrefix($0) } }?.key
    }

    private func adapterFiles() throws -> [(relative: String, url: URL)] {
        let root = Self.sources.appendingPathComponent("OttAdapters").standardizedFileURL.path + "/"
        return try swiftFiles("OttAdapters").map { url in
            (String(url.standardizedFileURL.path.dropFirst(root.count)), url)
        }
    }

    @Test func rule3_everyAdapterFileBelongsToAUnit() throws {
        let files = try adapterFiles()
        #expect(!files.isEmpty, "no sources under OttAdapters")
        let orphans = Self.unclaimed(files.map(\.relative), units: Self.adapterUnits)
        #expect(orphans.isEmpty, "rule 3: register these files in ArchitectureTests.adapterUnits: \(orphans)")
    }

    @Test func rule3_orphanDetectionFlagsAnUnregisteredAdapter() {
        let orphans = Self.unclaimed(["API/APIClient.swift", "Auth/SupabaseAuthAdapter.swift", "Cache/SQLiteStore.swift"], units: Self.adapterUnits)
        #expect(orphans == ["Cache/SQLiteStore.swift"])
        #expect(Self.unit(of: "Chat/APIClient+Chat.swift", units: Self.adapterUnits) == "APIClient")
    }

    @Test func rule3_adaptersNeverCallEachOther() throws {
        for (relative, url) in try adapterFiles() {
            guard let unit = Self.unit(of: relative, units: Self.adapterUnits) else { continue }  // reported above
            let text = try String(contentsOf: url, encoding: .utf8)
            for other in Self.adapterUnits.keys where other != unit {
                #expect(!text.contains(other), "rule 3: \(unit) (\(relative)) mentions \(other)")
            }
        }
    }

    @Test func importScannerSeesEveryFormOfImport() {
        let text = """
        import Foundation
        @testable import OttAdapters
        @_exported public import OttPlatform
        public import OttDomain
        package import OttKernel
        internal import Observation
        fileprivate import Security
        private import Dispatch
        @preconcurrency import Combine
        import struct Foundation.Date
          import   OttApp
        let notAnImport = "import Fake"
        """
        #expect(Self.importedModules(in: text) == [
            "Foundation", "OttAdapters", "OttPlatform", "OttDomain", "OttKernel", "Observation", "Security", "Dispatch", "Combine", "OttApp",
        ])
    }

    @Test func onlyCompositionImportsAdaptersOrPlatform() throws {
        for file in try swiftFiles("OttApp") where !file.path.contains("/Composition/") {
            let used = try imports(file).intersection(["OttAdapters", "OttPlatform"])
            #expect(used.isEmpty, "views and view models talk to application stores only: \(file.lastPathComponent) imports \(used.sorted())")
        }
    }

    /// Admin views see application stores and domain types only; wiring is OttComposition's job.
    @Test func adminViewsImportApplicationAndDomainOnly() throws {
        try assertImports("OttAdminUI", allowed: ["Foundation", "SwiftUI", "Charts", "AppKit", "OttApplication", "OttDomain", "OttKernel"], rule: "admin views")
    }

    /// The admin executable is a composition root over OttComposition: it never names an adapter.
    @Test func adminAppNeverImportsAdaptersOrPlatform() throws {
        try assertImports("OttAdmin", allowed: ["Foundation", "SwiftUI", "OttApplication", "OttKernel", "OttComposition", "OttAdminUI"], rule: "admin app")
    }

    @Test func snapshotToolUsesFakesNotAdapters() throws {
        try assertImports("AdminSnapshotTool", allowed: ["Foundation", "AppKit", "SwiftUI", "OttAdminUI", "OttApplication", "OttDomain", "OttKernel"], rule: "snapshot tool")
    }
}
