import Testing
@testable import OttCore
@Test func versionIsSet() { #expect(!OttCore.version.isEmpty) }
