import Foundation

/// The one function that decides what a conversation's message list contains. A port of
/// `clients/web/src/modules/chat/model/merge.ts` (ADR-007 section 1 and 2): three sources feed it
/// (a history page, an optimistic send, a server response), so there is one answer to "what is the
/// list right now".
///
/// - A sent message replaces the pending (`sending` / `failed`) copy that shares its `clientMsgId`.
/// - A pending message whose `clientMsgId` already has a sent copy is stale and dropped.
/// - Two sent messages with the same `id`: the later one wins (a changed message arrives whole),
///   except that a retract is final: a copy without `retractedAt` never replaces a retracted one
///   (a REST page that was in flight when the socket delivered the retract is stale).
/// - Order: sent by `seq`, then pending by `createdAt`; ties keep insertion order.
public enum MessageMerge {
    public static func merge(_ current: [ChatMessage], _ incoming: [ChatMessage]) -> [ChatMessage] {
        // An insertion-ordered map, so ties sort the way the web `Map` plus stable `sort` does.
        var order: [String] = []
        var byKey: [String: ChatMessage] = [:]
        var sentClientMsgIds = Set<String>()

        func put(_ message: ChatMessage) {
            let k = key(message)
            if let existing = byKey[k], existing.isSent, existing.isRetracted, message.isSent, !message.isRetracted { return }
            if byKey.updateValue(message, forKey: k) == nil { order.append(k) }
            if message.isSent { sentClientMsgIds.insert(message.clientMsgId) }
        }

        for message in current { put(message) }

        for message in incoming {
            if message.isSent {
                for k in order {
                    if let existing = byKey[k], !existing.isSent, existing.clientMsgId == message.clientMsgId { byKey[k] = nil }
                }
                order.removeAll { byKey[$0] == nil }
            } else if sentClientMsgIds.contains(message.clientMsgId) {
                continue
            }
            put(message)
        }

        let indexed = order.enumerated().map { (index: $0.offset, message: byKey[$0.element]!) }
        return indexed.sorted { lhs, rhs in
            if let before = precedes(lhs.message, rhs.message) { return before }
            return lhs.index < rhs.index
        }.map(\.message)
    }

    /// The highest server `seq` among sent messages; 0 when none is known (every real `seq` is >= 1).
    public static func highestKnownSeq(_ messages: [ChatMessage]) -> Int {
        messages.reduce(0) { max($0, $1.seq ?? 0) }
    }

    /// The lowest server `seq` among sent messages; nil when none is known.
    public static func lowestKnownSeq(_ messages: [ChatMessage]) -> Int? {
        messages.compactMap(\.seq).min()
    }

    private static func key(_ message: ChatMessage) -> String {
        if let serverId = message.serverId { return "sent:\(serverId)" }
        return "pending:\(message.clientMsgId)"
    }

    /// true: a before b. false: b before a. nil: tie, keep insertion order.
    private static func precedes(_ a: ChatMessage, _ b: ChatMessage) -> Bool? {
        switch (a.seq, b.seq) {
        case let (x?, y?): x == y ? nil : x < y
        case (_?, nil): true
        case (nil, _?): false
        case (nil, nil): a.createdAt == b.createdAt ? nil : a.createdAt < b.createdAt
        }
    }
}
