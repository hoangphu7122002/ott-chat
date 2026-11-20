import Foundation
import OttDomain

/// The personal friend QR (F1, FR-1.17, D-175) on `/api/v1` (services/identity). Every method throws `APIError`.
/// Its own port, not more methods on `PeopleAPIPort`: it is one feature, and the people port's fakes need not change for it.
public protocol FriendQrAPIPort: Sendable {
    /// `GET /me/qr`: my current token, created on first use.
    func myQr() async throws -> FriendQrDto
    /// `POST /me/qr/rotate`: a new token; the old one stops resolving at once. 429 when asked too often.
    func rotateMyQr() async throws -> FriendQrDto
    /// `GET /users/by-qr/:token`: whose QR this is, as `GET /users/:id` shows them. One 404 for every miss
    /// (malformed, unknown, rotated, owner deleted). Adding them is the ordinary `sendFriendRequest`.
    func userByQr(token: String) async throws -> UserProfileDto
}
