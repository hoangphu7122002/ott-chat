import Foundation
import OttKernel

// Mirrors services/chat/contract/api/*.ts. Property names equal the JSON keys.

public enum ConversationKind: WireEnum {
    case direct, group, unknown(String)
    public init(wire: String) {
        switch wire {
        case "direct": self = .direct
        case "group": self = .group
        default: self = .unknown(wire)
        }
    }
    public var wire: String {
        switch self {
        case .direct: "direct"
        case .group: "group"
        case let .unknown(value): value
        }
    }
}

public enum MemberRole: WireEnum {
    case owner, member, unknown(String)
    public init(wire: String) {
        switch wire {
        case "owner": self = .owner
        case "member": self = .member
        default: self = .unknown(wire)
        }
    }
    public var wire: String {
        switch self {
        case .owner: "owner"
        case .member: "member"
        case let .unknown(value): value
        }
    }
}

/// `MessageKindDto`. `system` is written by the server only.
public enum MessageKind: WireEnum {
    case text, image, video, document, poll, system, unknown(String)
    public init(wire: String) {
        switch wire {
        case "text": self = .text
        case "image": self = .image
        case "video": self = .video
        case "document": self = .document
        case "poll": self = .poll
        case "system": self = .system
        default: self = .unknown(wire)
        }
    }
    public var wire: String {
        switch self {
        case .text: "text"
        case .image: "image"
        case .video: "video"
        case .document: "document"
        case .poll: "poll"
        case .system: "system"
        case let .unknown(value): value
        }
    }
}

/// `SendableMessageKindDto`: what a client may send. Closed on purpose, so a
/// client can never ask for `system`.
public enum SendableMessageKind: String, Codable, Sendable, Hashable {
    case text, image, video, document, poll
}

/// `GET /conversations/:id/media?kind=`.
public enum MediaGalleryKind: WireEnum {
    /// `link` (FR-5.15, D-170): live text messages whose body holds an http(s) URL.
    case image, video, document, link, unknown(String)
    public init(wire: String) {
        switch wire {
        case "image": self = .image
        case "video": self = .video
        case "document": self = .document
        case "link": self = .link
        default: self = .unknown(wire)
        }
    }
    public var wire: String {
        switch self {
        case .image: "image"
        case .video: "video"
        case .document: "document"
        case .link: "link"
        case let .unknown(value): value
        }
    }
}

public struct ConversationDto: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let kind: ConversationKind
    public let name: String?
    public let avatarUrl: String?
    public let ownerId: String?
    public let createdAt: String
    public let lastMessageAt: String?
    public let lastMessagePreview: String?
    public let lastMessageSenderId: String?
    public let lastMessageSenderDisplayName: String?
    public let lastMessageSystem: SystemEventDto?
    public let lastMessageSystemPeople: [SystemPersonDto]?
    public let unreadCount: Int
    public let peerUserId: String?
    public let peerDisplayName: String?
    public let peerAvatarUrl: String?
    /// FR-2.11: the caller archived it and nothing has been said since (the server clears it on a new message).
    public var archivedAt: String?
    /// FR-2.11: marked unread by hand; opening the conversation clears it.
    public var markedUnreadAt: String?

    public init(
        id: String, kind: ConversationKind, name: String? = nil, avatarUrl: String? = nil, ownerId: String? = nil,
        createdAt: String, lastMessageAt: String? = nil, lastMessagePreview: String? = nil,
        lastMessageSenderId: String? = nil, lastMessageSenderDisplayName: String? = nil,
        lastMessageSystem: SystemEventDto? = nil, lastMessageSystemPeople: [SystemPersonDto]? = nil,
        unreadCount: Int = 0, peerUserId: String? = nil, peerDisplayName: String? = nil, peerAvatarUrl: String? = nil,
        archivedAt: String? = nil, markedUnreadAt: String? = nil
    ) {
        self.archivedAt = archivedAt; self.markedUnreadAt = markedUnreadAt
        self.id = id; self.kind = kind; self.name = name; self.avatarUrl = avatarUrl; self.ownerId = ownerId
        self.createdAt = createdAt; self.lastMessageAt = lastMessageAt; self.lastMessagePreview = lastMessagePreview
        self.lastMessageSenderId = lastMessageSenderId; self.lastMessageSenderDisplayName = lastMessageSenderDisplayName
        self.lastMessageSystem = lastMessageSystem; self.lastMessageSystemPeople = lastMessageSystemPeople
        self.unreadCount = unreadCount; self.peerUserId = peerUserId; self.peerDisplayName = peerDisplayName
        self.peerAvatarUrl = peerAvatarUrl
    }
}

public struct MediaDto: Codable, Sendable, Hashable {
    public let key: String
    public let contentType: String
    public let sizeBytes: Int
    public let filename: String?
    public let durationMs: Int?
    public let posterKey: String?

    public init(key: String, contentType: String, sizeBytes: Int, filename: String? = nil, durationMs: Int? = nil, posterKey: String? = nil) {
        self.key = key; self.contentType = contentType; self.sizeBytes = sizeBytes
        self.filename = filename; self.durationMs = durationMs; self.posterKey = posterKey
    }
}

public struct ReactionSummaryDto: Codable, Sendable, Hashable {
    public let code: String
    public let count: Int
    public let mine: Bool
    public init(code: String, count: Int, mine: Bool) { self.code = code; self.count = count; self.mine = mine }
}

public struct MessageDto: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let conversationId: String
    public let senderId: String
    public let senderDisplayName: String?
    public let kind: MessageKind
    public let body: String
    public let clientMsgId: String
    public let seq: Int
    public let createdAt: String
    public let media: MediaDto?
    public let poll: PollDto?
    public let system: SystemEventDto?
    public let systemPeople: [SystemPersonDto]?
    public let reactions: [ReactionSummaryDto]?
    public let retractedAt: String?
    public let retractedReason: String?

    public init(
        id: String, conversationId: String, senderId: String, senderDisplayName: String? = nil,
        kind: MessageKind, body: String, clientMsgId: String, seq: Int, createdAt: String,
        media: MediaDto? = nil, poll: PollDto? = nil, system: SystemEventDto? = nil, systemPeople: [SystemPersonDto]? = nil,
        reactions: [ReactionSummaryDto]? = nil, retractedAt: String? = nil, retractedReason: String? = nil
    ) {
        self.id = id; self.conversationId = conversationId; self.senderId = senderId
        self.senderDisplayName = senderDisplayName; self.kind = kind; self.body = body
        self.clientMsgId = clientMsgId; self.seq = seq; self.createdAt = createdAt; self.media = media; self.poll = poll
        self.system = system; self.systemPeople = systemPeople; self.reactions = reactions
        self.retractedAt = retractedAt; self.retractedReason = retractedReason
    }

    public var isRetracted: Bool { retractedAt != nil }
}

/// `GET /conversations/:id/messages?before=&limit=`. Also the shape of
/// `GET /conversations/:id/messages/search` (`MessageSearchPageDto`) and
/// `GET /conversations/:id/media` (`MediaGalleryPageDto`).
public struct MessagePageDto: Codable, Sendable, Hashable {
    public let items: [MessageDto]
    public let nextBeforeSeq: Int?
    public init(items: [MessageDto], nextBeforeSeq: Int?) { self.items = items; self.nextBeforeSeq = nextBeforeSeq }
}
public typealias MessageSearchPageDto = MessagePageDto
public typealias MediaGalleryPageDto = MessagePageDto

public struct MemberDto: Codable, Sendable, Hashable, Identifiable {
    public let userId: String
    public let role: MemberRole
    public let joinedAtSeq: Int
    public let lastReadSeq: Int
    public let displayName: String?
    public let avatarUrl: String?
    /// FR-3.9: true when this member's read mark is withheld (they, or the viewer, turned read
    /// receipts off). `lastReadSeq` is then 0 and meaningless. Absent on the wire means false.
    public let readHidden: Bool
    public var id: String { userId }

    public init(userId: String, role: MemberRole, joinedAtSeq: Int, lastReadSeq: Int, displayName: String? = nil, avatarUrl: String? = nil, readHidden: Bool = false) {
        self.userId = userId; self.role = role; self.joinedAtSeq = joinedAtSeq
        self.lastReadSeq = lastReadSeq; self.displayName = displayName; self.avatarUrl = avatarUrl
        self.readHidden = readHidden
    }

    private enum CodingKeys: String, CodingKey {
        case userId, role, joinedAtSeq, lastReadSeq, displayName, avatarUrl, readHidden
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        userId = try c.decode(String.self, forKey: .userId)
        role = try c.decode(MemberRole.self, forKey: .role)
        joinedAtSeq = try c.decode(Int.self, forKey: .joinedAtSeq)
        lastReadSeq = try c.decode(Int.self, forKey: .lastReadSeq)
        displayName = try c.decodeIfPresent(String.self, forKey: .displayName)
        avatarUrl = try c.decodeIfPresent(String.self, forKey: .avatarUrl)
        readHidden = try c.decodeIfPresent(Bool.self, forKey: .readHidden) ?? false
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(userId, forKey: .userId)
        try c.encode(role, forKey: .role)
        try c.encode(joinedAtSeq, forKey: .joinedAtSeq)
        try c.encode(lastReadSeq, forKey: .lastReadSeq)
        try c.encodeIfPresent(displayName, forKey: .displayName)
        try c.encodeIfPresent(avatarUrl, forKey: .avatarUrl)
        if readHidden { try c.encode(true, forKey: .readHidden) }
    }
}

public struct MemberPageDto: Codable, Sendable, Hashable {
    public let items: [MemberDto]
    public let formerMembers: [MemberDto]
    public init(items: [MemberDto], formerMembers: [MemberDto]) { self.items = items; self.formerMembers = formerMembers }
}

/// `GET /sync?since=&limit=`.
public struct SyncPageDto: Codable, Sendable, Hashable {
    public let items: [MessageDto]
    public let nextSince: Int
    public let hasMore: Bool
    public init(items: [MessageDto], nextSince: Int, hasMore: Bool) { self.items = items; self.nextSince = nextSince; self.hasMore = hasMore }
}

/// `GET /presence/:userId`.
public struct PresenceDto: Codable, Sendable, Hashable {
    public let userId: String
    public let online: Bool
    public init(userId: String, online: Bool) { self.userId = userId; self.online = online }
}

/// `GET /presence/friends` (FR-3.10, D-181): which of the caller's own friends are online. Only ids, and
/// only people the caller may see (a block or a hidden last seen on either side reads as offline).
public struct FriendsOnlineDto: Codable, Sendable, Hashable {
    public let online: [String]
    public init(online: [String]) { self.online = online }
}

/// `GET /conversations/:id/media/view-url`.
public struct MediaViewUrlResponse: Codable, Sendable, Hashable {
    public let url: String
    public let expiresAt: String
    public init(url: String, expiresAt: String) { self.url = url; self.expiresAt = expiresAt }
}

/// Presigned POST: `url`, form `fields`, and the object `key`. Used by the
/// media, conversation-avatar and profile-avatar upload-url routes.
public struct UploadUrlResponse: Codable, Sendable, Hashable {
    public let url: String
    public let fields: [String: String]
    public let key: String
    public init(url: String, fields: [String: String], key: String) { self.url = url; self.fields = fields; self.key = key }
}

// MARK: - Requests

/// `POST /conversations/:id/messages`.
public struct SendMessageRequest: Codable, Sendable, Hashable {
    public let kind: SendableMessageKind
    public let body: String
    public let clientMsgId: String
    public let media: MediaDto?
    public let poll: CreatePollRequest?
    public init(kind: SendableMessageKind, body: String, clientMsgId: String, media: MediaDto? = nil, poll: CreatePollRequest? = nil) {
        self.kind = kind; self.body = body; self.clientMsgId = clientMsgId; self.media = media; self.poll = poll
    }
}

/// `PUT /conversations/:id/messages/:messageId/reactions`.
public struct SetReactionRequest: Codable, Sendable, Hashable {
    public let code: String
    public init(code: String) { self.code = code }
}

/// `PUT /conversations/:id/preferences` answers 204. Absent means unchanged; at least one is required.
public struct UpdateConversationPreferencesRequest: Codable, Sendable, Hashable {
    public let archived: Bool?
    public let markedUnread: Bool?
    public init(archived: Bool? = nil, markedUnread: Bool? = nil) { self.archived = archived; self.markedUnread = markedUnread }
}

/// `PUT /conversations/:id/read` answers 204.
public struct ReadPositionRequest: Codable, Sendable, Hashable {
    public let seq: Int
    public init(seq: Int) { self.seq = seq }
}

/// `POST /conversations`.
public enum CreateConversationRequest: Codable, Sendable, Hashable {
    case direct(userId: String)
    case group(name: String, memberIds: [String])

    private enum Key: String, CodingKey { case kind, userId, name, memberIds }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        switch try c.decode(String.self, forKey: .kind) {
        case "direct": self = .direct(userId: try c.decode(String.self, forKey: .userId))
        case "group": self = .group(name: try c.decode(String.self, forKey: .name), memberIds: try c.decode([String].self, forKey: .memberIds))
        case let other: throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "kind \(other)")
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: Key.self)
        switch self {
        case let .direct(userId):
            try c.encode("direct", forKey: .kind); try c.encode(userId, forKey: .userId)
        case let .group(name, memberIds):
            try c.encode("group", forKey: .kind); try c.encode(name, forKey: .name); try c.encode(memberIds, forKey: .memberIds)
        }
    }
}

/// `PATCH /conversations/:id` (owner). `avatarUrl` may only be `null` (clear), so it is a flag.
public struct UpdateGroupRequest: Codable, Sendable, Hashable {
    public let name: String?
    public let avatarKey: String?
    public let clearAvatar: Bool

    public init(name: String? = nil, avatarKey: String? = nil, clearAvatar: Bool = false) {
        self.name = name; self.avatarKey = avatarKey; self.clearAvatar = clearAvatar
    }

    private enum Key: String, CodingKey { case name, avatarKey, avatarUrl }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        name = try c.decodeIfPresent(String.self, forKey: .name)
        avatarKey = try c.decodeIfPresent(String.self, forKey: .avatarKey)
        clearAvatar = c.contains(.avatarUrl)
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: Key.self)
        try c.encodeIfPresent(name, forKey: .name)
        try c.encodeIfPresent(avatarKey, forKey: .avatarKey)
        if clearAvatar { try c.encodeNil(forKey: .avatarUrl) }
    }
}

/// `POST /conversations/:id/members` and `POST /conversations/:id/owner`.
public struct UserIdRequest: Codable, Sendable, Hashable {
    public let userId: String
    public init(userId: String) { self.userId = userId }
}

/// `POST /conversations/:id/media/upload-url`.
public struct MediaUploadUrlRequest: Codable, Sendable, Hashable {
    public let contentType: String
    public let sizeBytes: Int
    public let filename: String?
    public init(contentType: String, sizeBytes: Int, filename: String? = nil) {
        self.contentType = contentType; self.sizeBytes = sizeBytes; self.filename = filename
    }
}

/// `POST /conversations/:id/avatar/upload-url` and `POST /me/avatar/upload-url`.
public struct AvatarUploadUrlRequest: Codable, Sendable, Hashable {
    public let contentType: String
    public let sizeBytes: Int
    public init(contentType: String, sizeBytes: Int) { self.contentType = contentType; self.sizeBytes = sizeBytes }
}
