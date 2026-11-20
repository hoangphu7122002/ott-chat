import Foundation
import OttKernel

/// `services/chat/contract/api/system-event.ts`: what happened to a group.
/// A type this client does not know decodes as `.unknown`.
public enum SystemEventDto: Codable, Sendable, Hashable {
    case groupCreated(actorId: String, name: String)
    case membersAdded(actorId: String, userIds: [String])
    case memberRemoved(actorId: String, userId: String)
    case memberLeft(actorId: String)
    /// D-176: joined through the group's invite link; `actorId` is the person who joined.
    case memberJoined(actorId: String)
    case renamed(actorId: String, name: String)
    case avatarChanged(actorId: String)
    case ownerTransferred(actorId: String, userId: String)
    case unknown(type: String)

    private enum Key: String, CodingKey { case type, actorId, name, userId, userIds }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        // A missing type must not fail the page it sits in.
        let type = try c.decodeIfPresent(String.self, forKey: .type) ?? ""
        func actor() throws -> String { try c.decode(String.self, forKey: .actorId) }
        do {
            switch type {
            case "group_created": self = .groupCreated(actorId: try actor(), name: try c.decode(String.self, forKey: .name))
            case "members_added": self = .membersAdded(actorId: try actor(), userIds: try c.decode([String].self, forKey: .userIds))
            case "member_removed": self = .memberRemoved(actorId: try actor(), userId: try c.decode(String.self, forKey: .userId))
            case "member_left": self = .memberLeft(actorId: try actor())
            case "member_joined": self = .memberJoined(actorId: try actor())
            case "renamed": self = .renamed(actorId: try actor(), name: try c.decode(String.self, forKey: .name))
            case "avatar_changed": self = .avatarChanged(actorId: try actor())
            case "owner_transferred": self = .ownerTransferred(actorId: try actor(), userId: try c.decode(String.self, forKey: .userId))
            default: self = .unknown(type: type)
            }
        } catch {
            // A known type with a payload this client cannot read: degrade, never crash.
            self = .unknown(type: type)
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: Key.self)
        switch self {
        case let .groupCreated(actorId, name):
            try c.encode("group_created", forKey: .type); try c.encode(actorId, forKey: .actorId); try c.encode(name, forKey: .name)
        case let .membersAdded(actorId, userIds):
            try c.encode("members_added", forKey: .type); try c.encode(actorId, forKey: .actorId); try c.encode(userIds, forKey: .userIds)
        case let .memberRemoved(actorId, userId):
            try c.encode("member_removed", forKey: .type); try c.encode(actorId, forKey: .actorId); try c.encode(userId, forKey: .userId)
        case let .memberLeft(actorId):
            try c.encode("member_left", forKey: .type); try c.encode(actorId, forKey: .actorId)
        case let .memberJoined(actorId):
            try c.encode("member_joined", forKey: .type); try c.encode(actorId, forKey: .actorId)
        case let .renamed(actorId, name):
            try c.encode("renamed", forKey: .type); try c.encode(actorId, forKey: .actorId); try c.encode(name, forKey: .name)
        case let .avatarChanged(actorId):
            try c.encode("avatar_changed", forKey: .type); try c.encode(actorId, forKey: .actorId)
        case let .ownerTransferred(actorId, userId):
            try c.encode("owner_transferred", forKey: .type); try c.encode(actorId, forKey: .actorId); try c.encode(userId, forKey: .userId)
        case let .unknown(type):
            try c.encode(type, forKey: .type)
        }
    }
}

/// One person a system line names, by current display name.
public struct SystemPersonDto: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let displayName: String
    public init(id: String, displayName: String) { self.id = id; self.displayName = displayName }
}
