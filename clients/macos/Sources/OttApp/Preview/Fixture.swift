import Foundation
import OttDomain
import OttKernel

/// Fixture data for every view state. Times are relative to today so day labels read "Today".
enum Fixture {
    static let me = AuthUser(id: "u-me", email: "you@example.com")
    static let linh = "u-linh"
    static let minh = "u-minh"

    static func iso(_ date: Date) -> String {
        date.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true))
    }

    /// Today at `hour:minute`, local time.
    static func today(_ hour: Int, _ minute: Int) -> String {
        let cal = Calendar.current
        let day = cal.date(bySettingHour: hour, minute: minute, second: 0, of: Date()) ?? Date()
        return iso(day)
    }

    static func ago(minutes: Int = 0, days: Int = 0) -> String {
        iso(Date().addingTimeInterval(-Double(minutes * 60 + days * 86_400)))
    }

    // MARK: Conversations

    static func conversations() -> [ConversationDto] {
        [
            ConversationDto(
                id: "c-linh", kind: .direct, createdAt: ago(days: 30), lastMessageAt: ago(minutes: 4),
                lastMessagePreview: "Are you free for lunch tomorrow?", lastMessageSenderId: linh,
                unreadCount: 2, peerUserId: linh, peerDisplayName: "Linh Tran"
            ),
            ConversationDto(
                id: "c-trip", kind: .group, name: "Cabin weekend", ownerId: me.id, createdAt: ago(days: 3),
                lastMessageAt: ago(minutes: 50), lastMessagePreview: "See you Saturday!", lastMessageSenderId: me.id,
                lastMessageSenderDisplayName: "You", unreadCount: 0
            ),
            ConversationDto(
                id: "c-design", kind: .group, name: "Design team", ownerId: minh, createdAt: ago(days: 20),
                lastMessageAt: ago(minutes: 190), lastMessagePreview: "Pushed the new mocks, take a look when you can.",
                lastMessageSenderId: "u-ana", lastMessageSenderDisplayName: "Ana Silva", unreadCount: 5
            ),
            ConversationDto(
                id: "c-minh", kind: .direct, createdAt: ago(days: 40), lastMessageAt: ago(days: 1),
                lastMessagePreview: "Thanks, that fixed it.", lastMessageSenderId: me.id,
                unreadCount: 0, peerUserId: minh, peerDisplayName: "Minh Pham"
            ),
            ConversationDto(
                id: "c-book", kind: .group, name: "Book club", ownerId: "u-ana", createdAt: ago(days: 60),
                lastMessageAt: ago(days: 3), lastMessagePreview: "", lastMessageSenderId: "u-ana",
                lastMessageSenderDisplayName: "Ana Silva",
                lastMessageSystem: .membersAdded(actorId: "u-ana", userIds: [linh, minh, "u-bo"]),
                lastMessageSystemPeople: [
                    SystemPersonDto(id: linh, displayName: "Linh Tran"), SystemPersonDto(id: minh, displayName: "Minh Pham"),
                    SystemPersonDto(id: "u-bo", displayName: "Bo Nguyen"),
                ],
                unreadCount: 0
            ),
            ConversationDto(id: "c-new", kind: .direct, createdAt: ago(days: 9), peerUserId: "u-kim", peerDisplayName: "Kim Le"),
        ]
    }

    // MARK: Group thread: runs, system lines, a retracted message, reactions, a receipt

    static func groupMessages() -> [MessageDto] {
        func m(_ seq: Int, _ sender: String, _ name: String?, _ body: String, _ time: String,
               reactions: [ReactionSummaryDto]? = nil, retracted: Bool = false) -> MessageDto {
            MessageDto(
                id: "m\(seq)", conversationId: "c-trip", senderId: sender, senderDisplayName: name, kind: .text,
                body: body, clientMsgId: "cm\(seq)", seq: seq, createdAt: time,
                reactions: reactions, retractedAt: retracted ? time : nil
            )
        }
        func sys(_ seq: Int, _ actor: String, _ name: String, _ event: SystemEventDto, _ time: String, people: [SystemPersonDto] = []) -> MessageDto {
            MessageDto(
                id: "m\(seq)", conversationId: "c-trip", senderId: actor, senderDisplayName: name, kind: .system,
                body: "", clientMsgId: "cm\(seq)", seq: seq, createdAt: time, system: event, systemPeople: people
            )
        }
        return [
            sys(1, me.id, "You", .groupCreated(actorId: me.id, name: "Weekend trip"), today(9, 0)),
            sys(2, me.id, "You", .membersAdded(actorId: me.id, userIds: [linh, minh]), today(9, 0),
                people: [SystemPersonDto(id: linh, displayName: "Linh Tran"), SystemPersonDto(id: minh, displayName: "Minh Pham")]),
            m(3, linh, "Linh Tran", "Morning! Are we still on for Saturday?", today(9, 10)),
            m(4, linh, "Linh Tran", "I can drive if someone books the cabin.", today(9, 11)),
            m(5, minh, "Minh Pham", "Booked it an hour ago, check your email.", today(9, 20)),
            m(6, me.id, "You", "Perfect, thank you both.", today(9, 21), reactions: [ReactionSummaryDto(code: "heart", count: 1, mine: false)]),
            m(7, me.id, "You", "I'll bring snacks and the speaker.", today(9, 22)),
            sys(8, minh, "Minh Pham", .renamed(actorId: minh, name: "Cabin weekend"), today(9, 30)),
            m(9, linh, "Linh Tran", "", today(9, 35), retracted: true),
            m(10, minh, "Minh Pham", "Weather looks great all weekend.", today(9, 40),
              reactions: [ReactionSummaryDto(code: "like", count: 2, mine: true), ReactionSummaryDto(code: "heart", count: 1, mine: false)]),
            m(11, me.id, "You", "See you Saturday!", today(9, 45)),
        ]
    }

    static func groupMembers() -> MemberPageDto {
        MemberPageDto(
            items: [
                MemberDto(userId: me.id, role: .owner, joinedAtSeq: 1, lastReadSeq: 11, displayName: "You"),
                MemberDto(userId: linh, role: .member, joinedAtSeq: 2, lastReadSeq: 11, displayName: "Linh Tran"),
                MemberDto(userId: minh, role: .member, joinedAtSeq: 2, lastReadSeq: 11, displayName: "Minh Pham"),
            ],
            formerMembers: []
        )
    }

    // MARK: Direct thread

    static func directMessages() -> [MessageDto] {
        func m(_ seq: Int, _ sender: String, _ body: String, _ time: String) -> MessageDto {
            MessageDto(
                id: "d\(seq)", conversationId: "c-linh", senderId: sender, senderDisplayName: sender == me.id ? "You" : "Linh Tran",
                kind: .text, body: body, clientMsgId: "dcm\(seq)", seq: seq, createdAt: time
            )
        }
        return [
            m(1, linh, "Hey, did you see the new office plan?", today(8, 40)),
            m(2, me.id, "Just opened it. Looks tight but fine.", today(8, 42)),
            m(3, linh, "Are you free for lunch tomorrow?", today(8, 50)),
        ]
    }

    static func directMembers() -> MemberPageDto {
        MemberPageDto(
            items: [
                MemberDto(userId: me.id, role: .member, joinedAtSeq: 1, lastReadSeq: 3, displayName: "You"),
                MemberDto(userId: linh, role: .member, joinedAtSeq: 1, lastReadSeq: 2, displayName: "Linh Tran"),
            ],
            formerMembers: []
        )
    }
}
