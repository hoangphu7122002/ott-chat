import Foundation
import Testing
import OttDomain

/// Review finding 6: logging a token pair or a session event must never print the secrets.
@Suite struct AuthTokensRedactionTests {
    private let tokens = AuthTokens(
        accessToken: "SECRET-ACCESS-123", refreshToken: "SECRET-REFRESH-456",
        expiresAt: Date(timeIntervalSince1970: 0), user: AuthUser(id: "user-1", email: "an@example.com")
    )

    @Test func descriptionsContainNoToken() {
        let outputs = [
            String(describing: tokens), String(reflecting: tokens), "\(tokens)", tokens.description, tokens.debugDescription,
            String(describing: [tokens]), String(describing: Optional(tokens)),
        ]
        for output in outputs {
            #expect(!output.contains("SECRET-ACCESS-123"), "\(output)")
            #expect(!output.contains("SECRET-REFRESH-456"), "\(output)")
        }
    }
}
