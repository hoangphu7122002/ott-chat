import Foundation
import OttKernel

/// Names and sentences for system lines and list rows (web `model/system-line.ts`,
/// `display-name.ts`). English only; the server stores ids, the client writes the sentence
/// with current names.
public enum DisplayNames {
    public static let unknownPerson = "Unknown user"

    /// A display name safe to render: trimmed, `unknown` when blank.
    public static func personName(_ displayName: String?, unknown: String = unknownPerson) -> String {
        let trimmed = displayName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return trimmed.isEmpty ? unknown : trimmed
    }

    /// `userId -> displayName` over current and former members; current wins (a rejoin).
    public static func nameByUserId(items: [MemberDto], formerMembers: [MemberDto] = []) -> [String: String] {
        var lookup: [String: String] = [:]
        for member in formerMembers + items {
            let name = member.displayName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if !name.isEmpty { lookup[member.userId] = name }
        }
        return lookup
    }

    /// Up to two initials, from the first and last word.
    public static func initials(_ name: String) -> String {
        let words = name.split(whereSeparator: { $0.isWhitespace })
        guard let first = words.first else { return "?" }
        var chosen = [first]
        if words.count > 1, let last = words.last { chosen.append(last) }
        return chosen.compactMap { $0.first.map { String($0).uppercased() } }.joined()
    }
}

public enum SystemLine {
    /// People "added" lists before saying "and N others".
    public static let addedNamesShown = 2

    public struct Names: Sendable {
        public let me: String
        public let names: [String: String]
        public let unknown: String
        public init(me: String, names: [String: String], unknown: String = DisplayNames.unknownPerson) {
            self.me = me; self.names = names; self.unknown = unknown
        }
    }

    public enum Role: Sendable { case subject, object }

    public static func person(_ userId: String, _ role: Role, _ n: Names) -> String {
        if userId == n.me { return role == .subject ? "You" : "you" }
        return DisplayNames.personName(n.names[userId], unknown: n.unknown)
    }

    /// "you" first, de-duplicated, at most two names, then "and N other(s)".
    public static func addedPeople(_ userIds: [String], _ n: Names) -> String {
        var seen = Set<String>()
        let unique = userIds.filter { seen.insert($0).inserted }
        let ordered = unique.filter { $0 == n.me } + unique.filter { $0 != n.me }
        let shown = ordered.prefix(addedNamesShown).map { person($0, .object, n) }
        let others = ordered.count - shown.count
        if others > 0 { return "\(shown[0]), \(shown[1]) and \(others) \(others == 1 ? "other" : "others")" }
        if shown.count == 2 { return "\(shown[0]) and \(shown[1])" }
        return shown.first ?? n.unknown
    }

    public static func people(of event: SystemEventDto) -> [String] {
        switch event {
        case let .membersAdded(actor, ids): [actor] + ids
        case let .memberRemoved(actor, id), let .ownerTransferred(actor, id): [actor, id]
        case let .groupCreated(actor, _), let .memberLeft(actor), let .memberJoined(actor), let .renamed(actor, _), let .avatarChanged(actor): [actor]
        case .unknown: []
        }
    }

    /// Ids the line cannot name yet (not me, not in `names`).
    public static func unresolved(_ event: SystemEventDto, names: [String: String], me: String) -> [String] {
        people(of: event).filter { $0 != me && names[$0] == nil }
    }

    /// The whole sentence. nil for a type this client does not know (draw nothing).
    public static func text(_ event: SystemEventDto, _ n: Names) -> String? {
        switch event {
        case let .groupCreated(actor, name): "\(person(actor, .subject, n)) created the group “\(name)”"
        case let .membersAdded(actor, ids): "\(person(actor, .subject, n)) added \(addedPeople(ids, n))"
        case let .memberRemoved(actor, id): "\(person(actor, .subject, n)) removed \(person(id, .object, n))"
        case let .memberLeft(actor): "\(person(actor, .subject, n)) left the group"
        case let .memberJoined(actor): "\(person(actor, .subject, n)) joined the group with the invite link"
        case let .renamed(actor, name): "\(person(actor, .subject, n)) renamed the group to “\(name)”"
        case let .avatarChanged(actor): "\(person(actor, .subject, n)) changed the group photo"
        case let .ownerTransferred(actor, id): "\(person(actor, .subject, n)) made \(person(id, .object, n)) the group owner"
        case .unknown: nil
        }
    }

    /// Names a system line in the thread resolves through, weakest first: actor name on the
    /// message, the members page, then `systemPeople` (resolved by the server at read time).
    public static func threadNames(_ message: ChatMessage, known: [String: String]) -> [String: String] {
        var names: [String: String] = [:]
        func put(_ id: String, _ name: String?) {
            let trimmed = name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if !trimmed.isEmpty { names[id] = trimmed }
        }
        put(message.senderId, message.senderDisplayName)
        for (id, name) in known { names[id] = name }
        for person in message.systemPeople { put(person.id, person.displayName) }
        return names
    }

    /// Names a conversation-list row can resolve for `lastMessageSystem`.
    public static func rowNames(_ c: ConversationDto, known: [String: String] = [:]) -> [String: String] {
        var names = known
        func put(_ id: String?, _ name: String?) {
            let trimmed = name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if let id, !trimmed.isEmpty { names[id] = trimmed }
        }
        put(c.lastMessageSenderId, c.lastMessageSenderDisplayName)
        for person in c.lastMessageSystemPeople ?? [] { put(person.id, person.displayName) }
        return names
    }
}
