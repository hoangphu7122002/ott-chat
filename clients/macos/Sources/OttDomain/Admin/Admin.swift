import Foundation
import OttKernel

// Mirrors services/identity/contract/api/admin.ts, services/chat/contract/api/admin.ts
// and services/analytics/contract/api/statistics.ts (reused by the admin app).

/// `GET /admin/me`. 403 = signed in but not an admin.
public struct AdminMeDto: Codable, Sendable, Hashable {
    public let userId: String
    public let email: String
    public let displayName: String
    public init(userId: String, email: String, displayName: String) { self.userId = userId; self.email = email; self.displayName = displayName }
}

public struct AdminUserDto: Codable, Sendable, Hashable, Identifiable {
    public let userId: String
    public let email: String
    public let displayName: String
    public let createdAt: String
    public let lockedUntil: String?
    public let deleted: Bool
    public let isAdmin: Bool
    public var id: String { userId }
    public init(userId: String, email: String, displayName: String, createdAt: String, lockedUntil: String?, deleted: Bool, isAdmin: Bool) {
        self.userId = userId; self.email = email; self.displayName = displayName; self.createdAt = createdAt
        self.lockedUntil = lockedUntil; self.deleted = deleted; self.isAdmin = isAdmin
    }
}

/// `GET /admin/users?q=&limit=&cursor=`.
public struct AdminUserPageDto: Codable, Sendable, Hashable {
    public let items: [AdminUserDto]
    public let nextCursor: String?
    public init(items: [AdminUserDto], nextCursor: String?) { self.items = items; self.nextCursor = nextCursor }
}

/// `POST /admin/users/:userId/lock` body (answers 204). Unlock has no body.
public struct AdminLockRequest: Codable, Sendable, Hashable {
    public let reason: String?
    public init(reason: String? = nil) { self.reason = reason }
}

public struct ModerationEntryDto: Codable, Sendable, Hashable, Identifiable {
    public let messageId: String
    public let conversationId: String
    public let conversationName: String?
    public let senderId: String
    public let senderName: String
    public let body: String?
    public let reason: String
    public let sentAt: String
    public let retractedAt: String
    public var id: String { messageId }
    public init(messageId: String, conversationId: String, conversationName: String?, senderId: String, senderName: String, body: String?, reason: String, sentAt: String, retractedAt: String) {
        self.messageId = messageId; self.conversationId = conversationId; self.conversationName = conversationName
        self.senderId = senderId; self.senderName = senderName; self.body = body; self.reason = reason
        self.sentAt = sentAt; self.retractedAt = retractedAt
    }
}

/// `GET /admin/moderation?limit=&cursor=`.
public struct ModerationPageDto: Codable, Sendable, Hashable {
    public let items: [ModerationEntryDto]
    public let nextCursor: String?
    public init(items: [ModerationEntryDto], nextCursor: String?) { self.items = items; self.nextCursor = nextCursor }
}

// MARK: - Analytics statistics

/// A UTC calendar day (`YYYY-MM-DD`) and its count.
public struct DailyCountDto: Codable, Sendable, Hashable, Identifiable {
    public let day: String
    public let count: Int
    public var id: String { day }
    public init(day: String, count: Int) { self.day = day; self.count = count }
}

/// `GET /analytics/messages-per-day`, `/dau`, `/registrations-per-day`.
public struct DailySeriesDto: Codable, Sendable, Hashable {
    public let points: [DailyCountDto]
    public init(points: [DailyCountDto]) { self.points = points }
}
public typealias MessagesPerDayDto = DailySeriesDto
public typealias DauDto = DailySeriesDto
public typealias RegistrationsPerDayDto = DailySeriesDto

public enum ContentKind: WireEnum {
    case text, image, video, document, reaction, unknown(String)
    public init(wire: String) {
        switch wire {
        case "text": self = .text
        case "image": self = .image
        case "video": self = .video
        case "document": self = .document
        case "reaction": self = .reaction
        default: self = .unknown(wire)
        }
    }
    public var wire: String {
        switch self {
        case .text: "text"
        case .image: "image"
        case .video: "video"
        case .document: "document"
        case .reaction: "reaction"
        case let .unknown(value): value
        }
    }
}

public struct ContentKindCountDto: Codable, Sendable, Hashable, Identifiable {
    public let kind: ContentKind
    public let count: Int
    public var id: String { kind.wire }
    public init(kind: ContentKind, count: Int) { self.kind = kind; self.count = count }
}

/// `GET /analytics/by-kind`.
public struct ByKindDto: Codable, Sendable, Hashable {
    public let kinds: [ContentKindCountDto]
    public init(kinds: [ContentKindCountDto]) { self.kinds = kinds }
}

public struct ReactionCountDto: Codable, Sendable, Hashable, Identifiable {
    public let code: String
    public let count: Int
    public var id: String { code }
    public init(code: String, count: Int) { self.code = code; self.count = count }
}

/// `GET /analytics/reactions`.
public struct ReactionsDto: Codable, Sendable, Hashable {
    public let reactions: [ReactionCountDto]
    public init(reactions: [ReactionCountDto]) { self.reactions = reactions }
}

public struct TopGroupDto: Codable, Sendable, Hashable, Identifiable {
    public let conversationId: String
    public let name: String
    public let messageCount: Int
    public var id: String { conversationId }
    public init(conversationId: String, name: String, messageCount: Int) { self.conversationId = conversationId; self.name = name; self.messageCount = messageCount }
}

/// `GET /analytics/top-groups`.
public struct TopGroupsDto: Codable, Sendable, Hashable {
    public let groups: [TopGroupDto]
    public init(groups: [TopGroupDto]) { self.groups = groups }
}

public struct MyActivityTotalsDto: Codable, Sendable, Hashable {
    public let messagesSent: Int
    public let reactionsGiven: Int
    public let activeDays: Int
    public init(messagesSent: Int, reactionsGiven: Int, activeDays: Int) { self.messagesSent = messagesSent; self.reactionsGiven = reactionsGiven; self.activeDays = activeDays }
}

/// `GET /analytics/me`.
public struct MyActivityDto: Codable, Sendable, Hashable {
    public let messagesPerDay: [DailyCountDto]
    public let kinds: [ContentKindCountDto]
    public let totals: MyActivityTotalsDto
    public init(messagesPerDay: [DailyCountDto], kinds: [ContentKindCountDto], totals: MyActivityTotalsDto) {
        self.messagesPerDay = messagesPerDay; self.kinds = kinds; self.totals = totals
    }
}

public struct AdminUserActivityDto: Codable, Sendable, Hashable, Identifiable {
    public let userId: String
    public let displayName: String
    public let email: String
    public let messagesSent: Int
    public let reactionsGiven: Int
    public let activeDays: Int
    public var id: String { userId }
    public init(userId: String, displayName: String, email: String, messagesSent: Int, reactionsGiven: Int, activeDays: Int) {
        self.userId = userId; self.displayName = displayName; self.email = email
        self.messagesSent = messagesSent; self.reactionsGiven = reactionsGiven; self.activeDays = activeDays
    }
}

/// `GET /analytics/admin/by-user?from=&to=&limit=&cursor=`.
public struct AdminUserActivityPageDto: Codable, Sendable, Hashable {
    public let items: [AdminUserActivityDto]
    public let nextCursor: String?
    public init(items: [AdminUserActivityDto], nextCursor: String?) { self.items = items; self.nextCursor = nextCursor }
}
