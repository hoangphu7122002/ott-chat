import Foundation

// Mirrors services/chat/contract/api/group-invite.ts (F2, FR-2.12, D-176).

/// `POST /conversations/:id/invite` body. Both fields optional: absent days is 7, absent uses is unlimited;
/// `expiresInDays: null` means the link never expires, so "absent" and "null" are different and are kept apart.
public struct CreateGroupInviteRequest: Codable, Sendable, Hashable {
    public enum Expiry: Sendable, Hashable {
        /// Leave the field out: the server's default (7 days).
        case standard
        case days(Int)
        case never
    }
    public let expiry: Expiry
    public let maxUses: Int?

    public init(expiry: Expiry = .standard, maxUses: Int? = nil) { self.expiry = expiry; self.maxUses = maxUses }

    private enum Key: String, CodingKey { case expiresInDays, maxUses }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        if c.contains(.expiresInDays) {
            expiry = (try c.decodeIfPresent(Int.self, forKey: .expiresInDays)).map(Expiry.days) ?? .never
        } else {
            expiry = .standard
        }
        maxUses = try c.decodeIfPresent(Int.self, forKey: .maxUses)
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: Key.self)
        switch expiry {
        case .standard: break
        case let .days(days): try c.encode(days, forKey: .expiresInDays)
        case .never: try c.encodeNil(forKey: .expiresInDays)
        }
        try c.encodeIfPresent(maxUses, forKey: .maxUses)
    }
}

/// `GET /conversations/:id/invite` payload: the terms and use count of the current link. **Never the token**:
/// the server keeps only a hash, so the token exists only in the reply to the call that made it.
public struct GroupInviteDto: Codable, Sendable, Hashable {
    public let createdAt: String
    /// nil: never expires.
    public let expiresAt: String?
    /// nil: unlimited.
    public let maxUses: Int?
    public let useCount: Int
    /// false once expired or used up (a revoked link is not listed at all).
    public let usable: Bool
    public init(createdAt: String, expiresAt: String?, maxUses: Int?, useCount: Int, usable: Bool) {
        self.createdAt = createdAt; self.expiresAt = expiresAt; self.maxUses = maxUses; self.useCount = useCount; self.usable = usable
    }
}

/// `POST /conversations/:id/invite` (201): the terms and, once, the token.
public struct CreatedGroupInviteDto: Codable, Sendable, Hashable {
    public let token: String
    public let createdAt: String
    public let expiresAt: String?
    public let maxUses: Int?
    public let useCount: Int
    public let usable: Bool
    public init(token: String, createdAt: String, expiresAt: String?, maxUses: Int?, useCount: Int, usable: Bool) {
        self.token = token; self.createdAt = createdAt; self.expiresAt = expiresAt; self.maxUses = maxUses; self.useCount = useCount; self.usable = usable
    }

    /// The same facts without the secret, for what a screen keeps after the link was shown.
    public var view: GroupInviteDto {
        GroupInviteDto(createdAt: createdAt, expiresAt: expiresAt, maxUses: maxUses, useCount: useCount, usable: usable)
    }
}

/// `GET /conversations/:id/invite`: `invite` is nil when there is no live link.
public struct GroupInviteStateDto: Codable, Sendable, Hashable {
    public let invite: GroupInviteDto?
    public init(invite: GroupInviteDto?) { self.invite = invite }
}

/// `POST /conversations/join/:token`. `joined` is false when the caller was already a member.
public struct JoinGroupResponse: Codable, Sendable, Hashable {
    public let conversationId: String
    public let joined: Bool
    public init(conversationId: String, joined: Bool) { self.conversationId = conversationId; self.joined = joined }
}

/// `detail.reason` on the 403 for someone the owner removed.
public let removedFromGroupReason = "REMOVED_FROM_GROUP"
