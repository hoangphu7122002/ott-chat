import Foundation
import Testing
@testable import OttDomain

private let me = "me"
private var utc: Calendar { var c = Calendar(identifier: .gregorian); c.timeZone = TimeZone(identifier: "UTC")!; return c }

private func at(_ day: Int, _ h: Int, _ m: Int) -> String {
    String(format: "2026-10-%02dT%02d:%02d:00.000Z", day, h, m)
}

private func msg(_ seq: Int, _ sender: String, _ time: String, kind: MessageKind = .text, body: String = "hi",
                 retracted: Bool = false, reactions: [ReactionSummaryDto]? = nil) -> ChatMessage {
    ChatMessage(sent: MessageDto(
        id: "m\(seq)", conversationId: "c", senderId: sender, senderDisplayName: sender, kind: kind, body: body,
        clientMsgId: "cm\(seq)", seq: seq, createdAt: time, reactions: reactions, retractedAt: retracted ? time : nil
    ))
}

@Suite struct ThreadLayoutTests {
    @Test func runsBreakOnSenderAndGap() {
        let messages = [
            msg(1, "a", at(19, 9, 0)), msg(2, "a", at(19, 9, 2)),   // one run
            msg(3, "a", at(19, 9, 20)),                              // gap > 5 min
            msg(4, "b", at(19, 9, 21)),                              // other sender
        ]
        let rows = ThreadLayout.layout(messages, myUserId: me, calendar: utc)
        #expect(rows.map(\.startsRun) == [true, false, true, true])
        #expect(rows.map(\.endsRun) == [false, true, true, true])
    }

    @Test func ownVersusOther() {
        let rows = ThreadLayout.layout([msg(1, me, at(19, 9, 0)), msg(2, "b", at(19, 9, 1))], myUserId: me, calendar: utc)
        #expect(rows.map(\.isMine) == [true, false])
        #expect(ThreadLayout.layout([msg(1, me, at(19, 9, 0))], myUserId: nil, calendar: utc)[0].isMine == false)
    }

    @Test func dayOpensOnFirstMessageAndOnNewDay() {
        let rows = ThreadLayout.layout([msg(1, "a", at(19, 23, 58)), msg(2, "a", at(19, 23, 59)), msg(3, "a", at(20, 0, 1))], myUserId: me, calendar: utc)
        #expect(rows.map(\.opensDay) == [true, false, true])
        // Same sender two minutes apart, but across midnight: a new run.
        #expect(rows[2].startsRun)
        #expect(rows[1].endsRun)
    }

    /// C1: a system line never takes a side, never joins a run, never sits in the middle of one.
    @Test func systemLinesAreExcludedFromRunsAndSides() {
        let messages = [
            msg(1, me, at(19, 9, 0)),
            msg(2, me, at(19, 9, 1), kind: .system),   // the actor is me: still not a bubble
            msg(3, me, at(19, 9, 2)),
        ]
        let rows = ThreadLayout.layout(messages, myUserId: me, calendar: utc)
        #expect(rows.map(\.kind) == [.message, .system, .message])
        #expect(rows[1].isMine == false)
        #expect(rows[0].endsRun)        // the system line ends the run
        #expect(rows[2].startsRun)      // and the next message starts a new one
    }

    @Test func receiptGoesOnNewestNonSystemOwnMessageSomeoneRead() {
        let members = [
            MemberDto(userId: me, role: .owner, joinedAtSeq: 1, lastReadSeq: 9),
            MemberDto(userId: "b", role: .member, joinedAtSeq: 1, lastReadSeq: 3),
        ]
        let messages = [
            msg(2, me, at(19, 9, 0)), msg(3, me, at(19, 9, 1)),
            msg(4, "b", at(19, 9, 2)),
            msg(5, me, at(19, 9, 3), kind: .system),   // "You renamed the group": must not take the receipt
            msg(6, me, at(19, 9, 4)),                  // nobody read this yet
        ]
        #expect(ThreadLayout.receiptSeq(messages, members: members, myUserId: me) == 3)
    }

    @Test func receiptIgnoresSelfAndFormerReadMarks() {
        let onlyMe = [MemberDto(userId: me, role: .owner, joinedAtSeq: 1, lastReadSeq: 9)]
        #expect(ThreadLayout.receiptSeq([msg(2, me, at(19, 9, 0))], members: onlyMe, myUserId: me) == nil)
    }

    @Test func hiddenMembersAreExcludedFromSeen() {
        let members = [
            MemberDto(userId: me, role: .owner, joinedAtSeq: 1, lastReadSeq: 9),
            MemberDto(userId: "b", role: .member, joinedAtSeq: 1, lastReadSeq: 5),
            MemberDto(userId: "c", role: .member, joinedAtSeq: 1, lastReadSeq: 0, readHidden: true),
        ]
        #expect(ThreadLayout.seenBy(members, seq: 4, callerId: me).map(\.userId) == ["b"])
        #expect(ThreadLayout.seenBy(members, seq: 6, callerId: me).isEmpty)
        #expect(ThreadLayout.readStatusLabel(members[2]) == "Read receipts off")
        #expect(ThreadLayout.readStatusLabel(members[1]) == nil)
    }

    @Test func allOthersHiddenNeverReachesSeen() {
        let members = [
            MemberDto(userId: me, role: .owner, joinedAtSeq: 1, lastReadSeq: 9),
            MemberDto(userId: "b", role: .member, joinedAtSeq: 1, lastReadSeq: 99, readHidden: true),
            MemberDto(userId: "c", role: .member, joinedAtSeq: 1, lastReadSeq: 0, readHidden: true),
        ]
        #expect(ThreadLayout.receiptSeq([msg(2, me, at(19, 9, 0))], members: members, myUserId: me) == nil)
    }

    @Test func receiptSkipsPendingMessages() {
        let pending = ChatMessage(pendingClientMsgId: "p", conversationId: "c", senderId: me, body: "x", createdAt: at(19, 9, 9))
        let members = [MemberDto(userId: "b", role: .member, joinedAtSeq: 1, lastReadSeq: 99)]
        #expect(ThreadLayout.receiptSeq([msg(2, me, at(19, 9, 0)), pending], members: members, myUserId: me) == 2)
    }

    @Test func canRetractOnlyOwnStoredLiveMessages() {
        let own = msg(1, me, at(19, 9, 0))
        #expect(ThreadLayout.canRetract(own, isMine: true))
        #expect(!ThreadLayout.canRetract(own, isMine: false))
        #expect(!ThreadLayout.canRetract(msg(2, me, at(19, 9, 0), retracted: true), isMine: true))
        #expect(!ThreadLayout.canRetract(msg(3, me, at(19, 9, 0), kind: .system), isMine: true))
        let pending = ChatMessage(pendingClientMsgId: "p", conversationId: "c", senderId: me, body: "x", createdAt: at(19, 9, 0))
        #expect(!ThreadLayout.canRetract(pending, isMine: true))
    }
}

@Suite struct PendingMergeTests {
    @Test func sentCopyReplacesPendingWithSameClientMsgId() {
        let pending = ChatMessage(pendingClientMsgId: "cm1", conversationId: "c", senderId: me, body: "x", createdAt: at(19, 9, 0))
        let merged = MessageMerge.merge([pending], [msg(1, me, at(19, 9, 0))])
        #expect(merged.count == 1)
        #expect(merged[0].isSent)
    }

    @Test func stalePendingNeverOverwritesSent() {
        let pending = ChatMessage(pendingClientMsgId: "cm1", conversationId: "c", senderId: me, body: "x", createdAt: at(19, 9, 0))
        let merged = MessageMerge.merge([msg(1, me, at(19, 9, 0))], [pending])
        #expect(merged.count == 1)
        #expect(merged[0].isSent)
    }

    @Test func sortsBySeqAndPendingLast() {
        let pending = ChatMessage(pendingClientMsgId: "p", conversationId: "c", senderId: me, body: "x", createdAt: at(19, 9, 0))
        let merged = MessageMerge.merge([pending, msg(3, "a", at(19, 9, 3))], [msg(1, "a", at(19, 9, 1)), msg(3, "a", at(19, 9, 3))])
        #expect(merged.map(\.clientMsgId) == ["cm1", "cm3", "p"])
    }
}

@Suite struct SystemLineTests {
    private let names = SystemLine.Names(me: me, names: ["a": "Ann", "b": "Bo", "c": "Cy", "d": "Di"])

    @Test func meIsYouAsSubjectAndyouAsObject() {
        #expect(SystemLine.text(.renamed(actorId: me, name: "Trip"), names) == "You renamed the group to “Trip”")
        #expect(SystemLine.text(.memberRemoved(actorId: "a", userId: me), names) == "Ann removed you")
        #expect(SystemLine.text(.ownerTransferred(actorId: me, userId: "b"), names) == "You made Bo the group owner")
    }

    @Test func addedListsYouFirstDedupesAndCapsAtTwoNames() {
        #expect(SystemLine.text(.membersAdded(actorId: "a", userIds: ["b", me]), names) == "Ann added you and Bo")
        #expect(SystemLine.text(.membersAdded(actorId: "a", userIds: ["b", "b"]), names) == "Ann added Bo")
        #expect(SystemLine.text(.membersAdded(actorId: "a", userIds: ["b", "c", "d"]), names) == "Ann added Bo, Cy and 1 other")
        #expect(SystemLine.text(.membersAdded(actorId: "a", userIds: ["b", "c", "d", "a"]), names) == "Ann added Bo, Cy and 2 others")
    }

    @Test func unnamedPeopleFallBackNeverToAnId() {
        let text = SystemLine.text(.memberLeft(actorId: "zzz-id"), names)
        #expect(text == "Unknown user left the group")
        let row = SystemLine.Names(me: me, names: [:], unknown: "someone")
        #expect(SystemLine.text(.memberRemoved(actorId: me, userId: "zzz-id"), row) == "You removed someone")
    }

    @Test func unknownEventDrawsNothing() {
        #expect(SystemLine.text(.unknown(type: "future"), names) == nil)
    }

    @Test func threadNamesLayerWeakestFirst() {
        let message = ChatMessage(sent: MessageDto(
            id: "m", conversationId: "c", senderId: "a", senderDisplayName: "Ann (msg)", kind: .system, body: "", clientMsgId: "cm",
            seq: 1, createdAt: at(19, 9, 0), systemPeople: [SystemPersonDto(id: "b", displayName: "Bo (server)")]
        ))
        let resolved = SystemLine.threadNames(message, known: ["a": "Ann (members)", "b": "Bo (members)"])
        #expect(resolved["a"] == "Ann (members)")     // members page beats the message's own sender name
        #expect(resolved["b"] == "Bo (server)")       // systemPeople beats everything
    }

    @Test func unresolvedListsOnlyUnnamedOthers() {
        let event = SystemEventDto.membersAdded(actorId: me, userIds: ["a", "x"])
        #expect(SystemLine.unresolved(event, names: ["a": "Ann"], me: me) == ["x"])
    }

    @Test func nameLookupIncludesFormerMembersAndCurrentWins() {
        let items = [MemberDto(userId: "a", role: .member, joinedAtSeq: 1, lastReadSeq: 0, displayName: "Ann New")]
        let former = [
            MemberDto(userId: "a", role: .member, joinedAtSeq: 1, lastReadSeq: 0, displayName: "Ann Old"),
            MemberDto(userId: "g", role: .member, joinedAtSeq: 1, lastReadSeq: 0, displayName: "Gone"),
            MemberDto(userId: "n", role: .member, joinedAtSeq: 1, lastReadSeq: 0, displayName: "  "),
        ]
        let lookup = DisplayNames.nameByUserId(items: items, formerMembers: former)
        #expect(lookup == ["a": "Ann New", "g": "Gone"])
    }

    @Test func initialsUseFirstAndLastWord() {
        #expect(DisplayNames.initials("Nguyen Hoang Phu") == "NP")
        #expect(DisplayNames.initials("linh") == "L")
        #expect(DisplayNames.initials("  ") == "?")
    }
}

@Suite struct ReactionsTests {
    @Test func settingReplacesMyPreviousCode() {
        let start = [ReactionSummaryDto(code: "like", count: 2, mine: true), ReactionSummaryDto(code: "heart", count: 1, mine: false)]
        let next = Reactions.setMine(start, code: "heart")
        #expect(next.contains(ReactionSummaryDto(code: "like", count: 1, mine: false)))
        #expect(next.contains(ReactionSummaryDto(code: "heart", count: 2, mine: true)))
    }

    @Test func removingDropsEmptyEntries() {
        let next = Reactions.removeMine([ReactionSummaryDto(code: "like", count: 1, mine: true)])
        #expect(next.isEmpty)
        #expect(Reactions.myCode(next) == nil)
    }

    @Test func everyServerCodeHasAnEmoji() {
        for code in Reactions.codes { #expect(Reactions.emoji(for: code) != "❔") }
    }
}

@Suite struct ConversationDisplayTests {
    private func convo(_ kind: ConversationKind = .group, name: String? = nil, peer: String? = nil, preview: String? = nil,
                       sender: String? = nil, senderName: String? = nil, at time: String? = "2026-10-19T09:00:00.000Z",
                       unread: Int = 0, system: SystemEventDto? = nil) -> ConversationDto {
        ConversationDto(
            id: "c", kind: kind, name: name, createdAt: "2026-10-01T00:00:00.000Z", lastMessageAt: time,
            lastMessagePreview: preview, lastMessageSenderId: sender, lastMessageSenderDisplayName: senderName,
            lastMessageSystem: system, unreadCount: unread, peerDisplayName: peer
        )
    }

    @Test func archivedAndManuallyUnreadAreFlagsOnTheRow() {
        var c = convo()
        #expect(!ConversationDisplay.isArchived(c))
        #expect(!ConversationDisplay.hasUnread(c))
        c.archivedAt = "2026-11-20T00:00:00.000Z"
        c.markedUnreadAt = "2026-11-20T00:00:00.000Z"
        #expect(ConversationDisplay.isArchived(c))
        #expect(ConversationDisplay.hasUnread(c))
    }

    @Test func linksAreHttpUrlsWithTrailingPunctuationTrimmed() {
        #expect(ConversationDisplay.links(in: "see https://example.com/a, and (http://b.example/x?y=1).") == ["https://example.com/a", "http://b.example/x?y=1"])
        #expect(ConversationDisplay.links(in: "example.com only").isEmpty)
        #expect(ConversationDisplay.links(in: "https://").isEmpty)
    }

    @Test func titleIsGroupNameOrPeerNameNeverBlank() {
        #expect(ConversationDisplay.title(convo(name: " Trip ")) == "Trip")
        #expect(ConversationDisplay.title(convo(name: nil)) == "Group")
        #expect(ConversationDisplay.title(convo(.direct, peer: "Linh")) == "Linh")
        #expect(ConversationDisplay.title(convo(.direct, peer: nil)) == "Unknown user")
    }

    @Test func previewRules() {
        #expect(ConversationDisplay.preview(convo(at: nil), me: me) == "No messages yet")
        #expect(ConversationDisplay.preview(convo(.direct, preview: "yo", sender: me), me: me) == "You: yo")
        #expect(ConversationDisplay.preview(convo(.group, preview: "yo", sender: "a", senderName: "Ann"), me: me) == "Ann: yo")
        #expect(ConversationDisplay.preview(convo(.direct, preview: "yo", sender: "a"), me: me) == "yo")
        let system = convo(.group, sender: "a", senderName: "Ann", system: .memberLeft(actorId: "a"))
        #expect(ConversationDisplay.preview(system, me: me) == "Ann left the group")   // no "Name:" prefix on a system line
    }

    @Test func searchMatchesTitleOrPreviewCaseInsensitively() {
        let c = convo(.direct, peer: "Linh Tran", preview: "Lunch tomorrow?")
        #expect(ConversationDisplay.matches(c, query: "linh"))
        #expect(ConversationDisplay.matches(c, query: "LUNCH"))
        #expect(ConversationDisplay.matches(c, query: "  "))
        #expect(!ConversationDisplay.matches(c, query: "zebra"))
    }

    @Test func unreadAndOrdering() {
        #expect(ConversationDisplay.hasUnread(convo(unread: 1)))
        #expect(!ConversationDisplay.hasUnread(convo(unread: 0)))
        let old = ConversationDto(id: "old", kind: .group, createdAt: "2026-10-01T00:00:00.000Z", lastMessageAt: "2026-10-02T00:00:00.000Z")
        let new = ConversationDto(id: "new", kind: .group, createdAt: "2026-09-01T00:00:00.000Z", lastMessageAt: "2026-10-05T00:00:00.000Z")
        #expect(ConversationDisplay.sorted([old, new]).map(\.id) == ["new", "old"])
    }

    @Test func timeLabels() {
        let now = OttDatesForTests.date("2026-10-19T12:00:00.000Z")
        let cal = utc
        let en = Locale(identifier: "en_GB")
        #expect(ConversationDisplay.timeLabel("2026-10-19T09:30:00.000Z", now: now, calendar: cal, locale: en) == "09:30")
        #expect(ConversationDisplay.timeLabel("2026-10-18T09:30:00.000Z", now: now, calendar: cal, locale: en) == "Yesterday")
        #expect(ConversationDisplay.timeLabel("2026-10-16T09:30:00.000Z", now: now, calendar: cal, locale: en) == "Fri")
        #expect(ConversationDisplay.timeLabel("2026-09-01T09:30:00.000Z", now: now, calendar: cal, locale: en) == "1 Sep")
        #expect(ConversationDisplay.timeLabel(nil, now: now, calendar: cal, locale: en) == "")
        #expect(ConversationDisplay.dayLabel("2026-10-19T09:30:00.000Z", now: now, calendar: cal) == "Today")
    }
}

private enum OttDatesForTests {
    static func date(_ s: String) -> Date { try! Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(s) }
}
