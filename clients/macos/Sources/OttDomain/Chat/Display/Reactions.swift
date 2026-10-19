import Foundation

/// Reaction math shared by the optimistic tap and tests (web `model/reactions.ts`).
public enum Reactions {
    /// The codes the server accepts (`reaction-code.ts`), in picker order.
    public static let codes = ["like", "heart", "haha", "wow", "sad", "angry"]

    public static func emoji(for code: String) -> String {
        switch code {
        case "like": "👍"
        case "heart": "❤️"
        case "haha": "😂"
        case "wow": "😮"
        case "sad": "😢"
        case "angry": "😡"
        default: "❔"
        }
    }

    /// Adds or replaces the caller's reaction: one per person per message.
    public static func setMine(_ current: [ReactionSummaryDto], code: String) -> [ReactionSummaryDto] {
        let without = removeMine(current)
        if without.contains(where: { $0.code == code }) {
            return without.map { $0.code == code ? ReactionSummaryDto(code: code, count: $0.count + 1, mine: true) : $0 }
        }
        return without + [ReactionSummaryDto(code: code, count: 1, mine: true)]
    }

    public static func removeMine(_ current: [ReactionSummaryDto]) -> [ReactionSummaryDto] {
        guard let mine = current.first(where: { $0.mine }) else { return current }
        return current
            .map { $0.code == mine.code ? ReactionSummaryDto(code: $0.code, count: $0.count - 1, mine: false) : $0 }
            .filter { $0.count > 0 }
    }

    public static func myCode(_ current: [ReactionSummaryDto]) -> String? { current.first(where: { $0.mine })?.code }
}
