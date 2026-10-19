import Foundation

/// The one function that decides what a conversation's message list contains. A port of
/// `clients/web/src/modules/chat/model/merge.ts` (ADR-007 section 1 and 2): three sources feed it
/// (a history page, an optimistic send, a server response), so there is one answer to "what is the
/// list right now".
///
/// - A `sent` message replaces the `sending` copy that shares its `clientMsgId`.
/// - A `sending` message whose `clientMsgId` already has a `sent` copy is stale and dropped.
/// - Two `sent` messages with the same `id`: the later one wins (a changed message arrives whole).
/// - Order: `sent` by `seq`, then `sending` by `createdAt`.
public enum MessageMerge {
    public static func merge(_ current: [ChatMessage], _ incoming: [ChatMessage]) -> [ChatMessage] {
        // An insertion-ordered map, so ties sort the way the web `Map` plus stable `sort` does.
        var order: [String] = []
        var byKey: [String: ChatMessage] = [:]

        func put(_ message: ChatMessage) {
            let k = key(message)
            if byKey.updateValue(message, forKey: k) == nil { order.append(k) }
        }
        func remove(_ k: String) {
            byKey[k] = nil
            order.removeAll { $0 == k }
        }

        for message in current { put(message) }

        for message in incoming {
            switch message {
            case let .sent(dto):
                for k in order {
                    if case let .sending(copy)? = byKey[k], copy.clientMsgId == dto.clientMsgId { remove(k) }
                }
            case let .sending(draft):
                let hasSentCopy = byKey.values.contains { existing in
                    if case let .sent(dto) = existing { dto.clientMsgId == draft.clientMsgId } else { false }
                }
                if hasSentCopy { continue }
            }
            put(message)
        }

        let indexed = order.enumerated().map { (index: $0.offset, message: byKey[$0.element]!) }
        return indexed.sorted { lhs, rhs in
            if let before = precedes(lhs.message, rhs.message) { return before }
            return lhs.index < rhs.index
        }.map(\.message)
    }

    /// The highest server `seq` among `sent` messages; 0 when none is known (every real `seq` is >= 1).
    public static func highestKnownSeq(_ messages: [ChatMessage]) -> Int {
        messages.reduce(0) { max($0, $1.seq ?? 0) }
    }

    private static func key(_ message: ChatMessage) -> String {
        switch message {
        case let .sent(dto): "sent:\(dto.id)"
        case let .sending(draft): "sending:\(draft.clientMsgId)"
        }
    }

    /// true: a before b. false: b before a. nil: tie, keep insertion order.
    private static func precedes(_ a: ChatMessage, _ b: ChatMessage) -> Bool? {
        switch (a, b) {
        case let (.sent(x), .sent(y)): x.seq == y.seq ? nil : x.seq < y.seq
        case (.sent, .sending): true
        case (.sending, .sent): false
        case let (.sending(x), .sending(y)): x.createdAt == y.createdAt ? nil : x.createdAt < y.createdAt
        }
    }
}
