import Foundation

// Mirrors services/identity/contract/api/qr.ts (F1, FR-1.17, D-175).

/// `GET /me/qr`, `POST /me/qr/rotate`: my current friend-QR token. Rotating makes the previous one stop
/// resolving at once. Adding a person after a scan is the ordinary `POST /friend-requests`.
public struct FriendQrDto: Codable, Sendable, Hashable {
    public let token: String
    public init(token: String) { self.token = token }
}
