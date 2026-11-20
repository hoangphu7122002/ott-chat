import Foundation
import OttKernel

/// How a thread is laid out (web `model/thread-layout.ts`): system lines first and excluded
/// from sides, runs and receipts; then runs, day openers and own-vs-other. Pure.
public enum ThreadLayout {
    /// Two messages from one sender further apart than this are not one run.
    public static let runBreak: TimeInterval = 5 * 60

    public struct Row: Sendable, Hashable, Identifiable {
        public enum Kind: Sendable, Hashable { case system, message }
        public let message: ChatMessage
        public let kind: Kind
        public let opensDay: Bool
        public let isMine: Bool
        public let startsRun: Bool
        public let endsRun: Bool
        public var id: String { message.id }
    }

    public static func sameDay(_ a: String, _ b: String, calendar: Calendar = .current) -> Bool {
        guard let x = OttDates.parse(a), let y = OttDates.parse(b) else { return a == b }
        return calendar.isDate(x, inSameDayAs: y)
    }

    /// Same sender, same day, close in time, neither a system line.
    public static func continuesRun(_ previous: ChatMessage, _ next: ChatMessage, calendar: Calendar = .current) -> Bool {
        if previous.isSystem || next.isSystem { return false }
        if previous.senderId != next.senderId { return false }
        if !sameDay(previous.createdAt, next.createdAt, calendar: calendar) { return false }
        guard let x = OttDates.parse(previous.createdAt), let y = OttDates.parse(next.createdAt) else { return false }
        return y.timeIntervalSince(x) < runBreak
    }

    public static func layout(_ messages: [ChatMessage], myUserId: String?, calendar: Calendar = .current) -> [Row] {
        messages.enumerated().map { index, message in
            let previous = index > 0 ? messages[index - 1] : nil
            let next = index + 1 < messages.count ? messages[index + 1] : nil
            let opensDay = previous.map { !sameDay($0.createdAt, message.createdAt, calendar: calendar) } ?? true
            if message.isSystem {
                return Row(message: message, kind: .system, opensDay: opensDay, isMine: false, startsRun: false, endsRun: false)
            }
            let startsRun = opensDay || (previous.map { !continuesRun($0, message, calendar: calendar) } ?? true)
            let endsRun = next.map { !continuesRun(message, $0, calendar: calendar) } ?? true
            return Row(message: message, kind: .message, opensDay: opensDay, isMine: message.senderId == myUserId, startsRun: startsRun, endsRun: endsRun)
        }
    }

    /// Other current members whose read mark is at or past `seq`. Pass current members only.
    /// Members with `readHidden` (receipts off, FR-3.9) never count: their mark is meaningless.
    public static func seenBy(_ members: [MemberDto], seq: Int, callerId: String) -> [MemberDto] {
        members.filter { $0.userId != callerId && !$0.readHidden && $0.lastReadSeq >= seq }
    }

    /// The `seq` of the one message that shows "Seen": the newest own non-system sent message
    /// that some other member has read. System lines never carry it.
    public static func receiptSeq(_ messages: [ChatMessage], members: [MemberDto], myUserId: String) -> Int? {
        for message in messages.reversed() {
            if message.isSystem { continue }
            guard message.isSent, message.senderId == myUserId, let seq = message.seq else { continue }
            if !seenBy(members, seq: seq, callerId: myUserId).isEmpty { return seq }
        }
        return nil
    }

    /// Line for a member in a per-person read list; nil when the usual line applies.
    public static func readStatusLabel(_ member: MemberDto) -> String? {
        member.readHidden ? "Read receipts off" : nil
    }

    /// Whether this bubble offers Retract: own, stored, not already retracted.
    public static func canRetract(_ message: ChatMessage, isMine: Bool) -> Bool {
        isMine && message.isSent && !message.isRetracted && !message.isSystem
    }
}
