import Foundation
import OttKernel

// Mirrors services/identity/contract/api/{profile,user-search,contact,people}.ts.

/// `GET /me`, `PATCH /me`.
public struct ProfileDto: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let email: String
    public let displayName: String
    public let avatarUrl: String?
    /// FR-3.9 privacy toggles. Absent on the wire means on.
    public let showReadReceipts: Bool
    public let showLastSeen: Bool

    public init(id: String, email: String, displayName: String, avatarUrl: String? = nil, showReadReceipts: Bool = true, showLastSeen: Bool = true) {
        self.id = id; self.email = email; self.displayName = displayName; self.avatarUrl = avatarUrl
        self.showReadReceipts = showReadReceipts; self.showLastSeen = showLastSeen
    }

    private enum CodingKeys: String, CodingKey { case id, email, displayName, avatarUrl, showReadReceipts, showLastSeen }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        email = try c.decode(String.self, forKey: .email)
        displayName = try c.decode(String.self, forKey: .displayName)
        avatarUrl = try c.decodeIfPresent(String.self, forKey: .avatarUrl)
        showReadReceipts = try c.decodeIfPresent(Bool.self, forKey: .showReadReceipts) ?? true
        showLastSeen = try c.decodeIfPresent(Bool.self, forKey: .showLastSeen) ?? true
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(email, forKey: .email)
        try c.encode(displayName, forKey: .displayName)
        try c.encodeIfPresent(avatarUrl, forKey: .avatarUrl)
        try c.encode(showReadReceipts, forKey: .showReadReceipts)
        try c.encode(showLastSeen, forKey: .showLastSeen)
    }
}

/// `PATCH /me { showReadReceipts?, showLastSeen? }` (204, no body). Send only the changed field.
public struct UpdatePrivacyRequest: Codable, Sendable, Hashable {
    public let showReadReceipts: Bool?
    public let showLastSeen: Bool?
    public init(showReadReceipts: Bool? = nil, showLastSeen: Bool? = nil) {
        self.showReadReceipts = showReadReceipts; self.showLastSeen = showLastSeen
    }
}

/// `PATCH /me`. `avatarUrl` may only be `null` (clear), so it is a flag; set an avatar with `avatarKey`.
public struct UpdateProfileRequest: Codable, Sendable, Hashable {
    public let displayName: String?
    public let avatarKey: String?
    public let clearAvatar: Bool

    public init(displayName: String? = nil, avatarKey: String? = nil, clearAvatar: Bool = false) {
        self.displayName = displayName; self.avatarKey = avatarKey; self.clearAvatar = clearAvatar
    }

    private enum Key: String, CodingKey { case displayName, avatarKey, avatarUrl }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        displayName = try c.decodeIfPresent(String.self, forKey: .displayName)
        avatarKey = try c.decodeIfPresent(String.self, forKey: .avatarKey)
        clearAvatar = c.contains(.avatarUrl)
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: Key.self)
        try c.encodeIfPresent(displayName, forKey: .displayName)
        try c.encodeIfPresent(avatarKey, forKey: .avatarKey)
        if clearAvatar { try c.encodeNil(forKey: .avatarUrl) }
    }
}

/// `GET /users?q=` (a bare JSON array). Only the caller's own match carries `email`.
public struct UserSearchResultDto: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let displayName: String
    public let email: String?
    public init(id: String, displayName: String, email: String? = nil) { self.id = id; self.displayName = displayName; self.email = email }
}

/// `GET /contacts` (a bare JSON array of friends).
public struct ContactDto: Codable, Sendable, Hashable, Identifiable {
    public let contactId: String
    public let displayName: String?
    public let avatarUrl: String?
    public let createdAt: String
    public var id: String { contactId }
    public init(contactId: String, displayName: String?, avatarUrl: String?, createdAt: String) {
        self.contactId = contactId; self.displayName = displayName; self.avatarUrl = avatarUrl; self.createdAt = createdAt
    }
}

/// `POST /contacts` body and its 201 response.
public struct AddContactRequest: Codable, Sendable, Hashable {
    public let contactId: String
    public init(contactId: String) { self.contactId = contactId }
}
public typealias AddContactResponse = AddContactRequest

public enum FriendshipState: WireEnum {
    case none, outgoing, incoming, friends, blockedByMe, unknown(String)
    public init(wire: String) {
        switch wire {
        case "none": self = .none
        case "outgoing": self = .outgoing
        case "incoming": self = .incoming
        case "friends": self = .friends
        case "blocked_by_me": self = .blockedByMe
        default: self = .unknown(wire)
        }
    }
    public var wire: String {
        switch self {
        case .none: "none"
        case .outgoing: "outgoing"
        case .incoming: "incoming"
        case .friends: "friends"
        case .blockedByMe: "blocked_by_me"
        case let .unknown(value): value
        }
    }
}

/// `GET /users/:id`. Never the email.
public struct UserProfileDto: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let displayName: String
    public let avatarUrl: String?
    public let friendship: FriendshipState
    public init(id: String, displayName: String, avatarUrl: String?, friendship: FriendshipState) {
        self.id = id; self.displayName = displayName; self.avatarUrl = avatarUrl; self.friendship = friendship
    }
}

public enum FriendRequestStatus: WireEnum {
    case pending, accepted, declined, cancelled, unknown(String)
    public init(wire: String) {
        switch wire {
        case "pending": self = .pending
        case "accepted": self = .accepted
        case "declined": self = .declined
        case "cancelled": self = .cancelled
        default: self = .unknown(wire)
        }
    }
    public var wire: String {
        switch self {
        case .pending: "pending"
        case .accepted: "accepted"
        case .declined: "declined"
        case .cancelled: "cancelled"
        case let .unknown(value): value
        }
    }
}

/// `GET /friend-requests?direction=`.
public enum FriendRequestDirection: String, Codable, Sendable, Hashable {
    case incoming, outgoing
}

public struct FriendRequestPersonDto: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let displayName: String
    public let avatarUrl: String?
    public init(id: String, displayName: String, avatarUrl: String?) { self.id = id; self.displayName = displayName; self.avatarUrl = avatarUrl }
}

public struct FriendRequestDto: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let fromUserId: String
    public let toUserId: String
    public let status: FriendRequestStatus
    public let createdAt: String
    public let other: FriendRequestPersonDto
    public init(id: String, fromUserId: String, toUserId: String, status: FriendRequestStatus, createdAt: String, other: FriendRequestPersonDto) {
        self.id = id; self.fromUserId = fromUserId; self.toUserId = toUserId; self.status = status; self.createdAt = createdAt; self.other = other
    }
}

/// `POST /friend-requests`.
public struct SendFriendRequest: Codable, Sendable, Hashable {
    public let userId: String
    public init(userId: String) { self.userId = userId }
}

/// `GET /blocks` (a bare JSON array).
public struct BlockedUserDto: Codable, Sendable, Hashable, Identifiable {
    public let userId: String
    public let displayName: String
    public let blockedAt: String
    public var id: String { userId }
    public init(userId: String, displayName: String, blockedAt: String) { self.userId = userId; self.displayName = displayName; self.blockedAt = blockedAt }
}

/// `detail.reason` on the 403 for a blocked pair.
public let blockedReason = "BLOCKED"
