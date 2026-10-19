import Foundation
import Testing
@testable import OttApplication
import OttDomain

@Suite struct SessionEventRedactionTests {
    @Test func refreshedEventPrintsNoToken() {
        let tokens = makeTokens(access: "SECRET-ACCESS-123", refresh: "SECRET-REFRESH-456")
        let event = SessionEvent.refreshed(tokens)
        for output in [String(describing: event), String(reflecting: event), "\(event)"] {
            #expect(!output.contains("SECRET-ACCESS-123"), "\(output)")
            #expect(!output.contains("SECRET-REFRESH-456"), "\(output)")
        }
    }
}
