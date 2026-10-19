import Foundation
import OttKernel

/// What a conversation-list row shows (web `ConversationListItem`): title, preview, time.
public enum ConversationDisplay {
    public static func title(_ c: ConversationDto) -> String {
        switch c.kind {
        case .direct: return DisplayNames.personName(c.peerDisplayName)
        default:
            let name = c.name?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return name.isEmpty ? "Group" : name
        }
    }

    public static func hasActivity(_ c: ConversationDto) -> Bool { c.lastMessageAt != nil }

    /// "No messages yet", the system sentence, "You: text", "Name: text" in a group, or the text.
    public static func preview(_ c: ConversationDto, me: String?) -> String {
        guard hasActivity(c) else { return "No messages yet" }
        if let system = c.lastMessageSystem {
            let names = SystemLine.Names(me: me ?? "", names: SystemLine.rowNames(c), unknown: "someone")
            return SystemLine.text(system, names) ?? ""
        }
        let text = c.lastMessagePreview ?? ""
        if text.isEmpty { return "" }
        if let me, c.lastMessageSenderId == me { return "You: \(text)" }
        if c.kind == .group {
            let who = c.lastMessageSenderDisplayName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if !who.isEmpty { return "\(who): \(text)" }
        }
        return text
    }

    public static func hasUnread(_ c: ConversationDto) -> Bool { c.unreadCount > 0 }

    /// Case-insensitive match on title or preview text. A blank query matches everything.
    public static func matches(_ c: ConversationDto, query: String) -> Bool {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if q.isEmpty { return true }
        return title(c).localizedCaseInsensitiveContains(q) || (c.lastMessagePreview ?? "").localizedCaseInsensitiveContains(q)
    }

    /// Newest activity first; conversations with none sort by creation.
    public static func sorted(_ list: [ConversationDto]) -> [ConversationDto] {
        list.sorted { ($0.lastMessageAt ?? $0.createdAt) > ($1.lastMessageAt ?? $1.createdAt) }
    }

    /// Time for a row: clock today, "Yesterday", weekday within a week, else "d MMM".
    public static func timeLabel(_ iso: String?, now: Date = Date(), calendar: Calendar = .current, locale: Locale = Locale(identifier: "en_GB")) -> String {
        guard let iso, let date = OttDates.parse(iso) else { return "" }
        if calendar.isDate(date, inSameDayAs: now) { return clock(date, calendar, locale) }
        if let y = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: y) { return "Yesterday" }
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)).day ?? 99
        let f = DateFormatter(); f.calendar = calendar; f.timeZone = calendar.timeZone; f.locale = locale
        if days < 7 { f.setLocalizedDateFormatFromTemplate("EEE"); return f.string(from: date) }
        f.setLocalizedDateFormatFromTemplate("d MMM"); return f.string(from: date)
    }

    public static func clock(_ date: Date, _ calendar: Calendar = .current, _ locale: Locale = Locale(identifier: "en_GB")) -> String {
        let f = DateFormatter(); f.calendar = calendar; f.timeZone = calendar.timeZone; f.locale = locale
        f.setLocalizedDateFormatFromTemplate("HH:mm"); return f.string(from: date)
    }

    /// The label above the first message of a day.
    public static func dayLabel(_ iso: String, now: Date = Date(), calendar: Calendar = .current, locale: Locale = Locale(identifier: "en_GB")) -> String {
        guard let date = OttDates.parse(iso) else { return "" }
        if calendar.isDate(date, inSameDayAs: now) { return "Today" }
        if let y = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: y) { return "Yesterday" }
        let f = DateFormatter(); f.calendar = calendar; f.timeZone = calendar.timeZone; f.locale = locale
        f.setLocalizedDateFormatFromTemplate("EEEE d MMMM"); return f.string(from: date)
    }
}
