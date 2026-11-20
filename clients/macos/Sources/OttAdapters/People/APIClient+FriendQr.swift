import Foundation
import OttApplication
import OttDomain

extension APIClient: FriendQrAPIPort {
    public func myQr() async throws -> FriendQrDto { try await get("/me/qr") }

    public func rotateMyQr() async throws -> FriendQrDto { try await send(.post("/me/qr/rotate")) }

    public func userByQr(token: String) async throws -> UserProfileDto {
        try await get("/users/by-qr/\(InviteTokenPath.component(token))")
    }
}

/// A token is URL-safe by construction; this only keeps a pasted oddity (a slash, a space) from changing the
/// path. The server answers any bad token with the one 404 either way.
enum InviteTokenPath {
    private static let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~")

    static func component(_ token: String) -> String {
        token.addingPercentEncoding(withAllowedCharacters: allowed) ?? ""
    }
}
