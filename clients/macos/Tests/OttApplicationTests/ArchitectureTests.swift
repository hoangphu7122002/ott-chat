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
        let text = try String(contentsOf: file, encoding: .utf8)
        let pattern = try NSRegularExpression(pattern: #"^\s*(?:@_exported\s+)?import\s+(?:(?:struct|class|enum|protocol|func|var|let|typealias)\s+)?([A-Za-z0-9_]+)"#, options: .anchorsMatchLines)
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
        try assertImports("OttPlatform", allowed: ["Foundation", "Security", "OttKernel"], rule: "platform is generic")
    }

    /// Rule 3. Each adapter below is one unit (the API client spans its feature extensions).
    /// No unit may mention another unit's types: shared code belongs in OttPlatform.
    @Test func rule3_adaptersNeverCallEachOther() throws {
        let units: [String: [String]] = [
            "APIClient": ["API", "Chat", "People", "Admin"],
            "SupabaseAuthAdapter": ["Auth/SupabaseAuthAdapter.swift"],
            "KeychainTokenStore": ["Auth/KeychainTokenStore.swift"],
            "InMemoryTokenStore": ["Auth/InMemoryTokenStore.swift"],
        ]
        for (unit, paths) in units {
            let others = units.keys.filter { $0 != unit }
            for path in paths {
                let url = Self.sources.appendingPathComponent("OttAdapters").appendingPathComponent(path)
                let files = url.pathExtension == "swift" ? [url] : try swiftFiles("OttAdapters/\(path)")
                #expect(!files.isEmpty, "no sources for \(unit)")
                for file in files {
                    let text = try String(contentsOf: file, encoding: .utf8)
                    for other in others {
                        #expect(!text.contains(other), "rule 3: \(unit) (\(file.lastPathComponent)) mentions \(other)")
                    }
                }
            }
        }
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
