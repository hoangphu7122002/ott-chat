import Foundation
import OttDomain

/// Everything one sidebar row draws, computed from a `ConversationDto` by the pure display rules.
struct ConversationRowModel: Identifiable, Equatable {
    let id: String
    let title: String
    let preview: String
    let time: String
    let hasUnread: Bool
    let unreadCount: Int
    let isGroup: Bool

    init(_ c: ConversationDto, me: String?, now: Date = Date()) {
        id = c.id
        title = ConversationDisplay.title(c)
        preview = ConversationDisplay.preview(c, me: me)
        time = ConversationDisplay.timeLabel(c.lastMessageAt, now: now)
        hasUnread = ConversationDisplay.hasUnread(c)
        unreadCount = c.unreadCount
        isGroup = c.kind == .group
    }
}
