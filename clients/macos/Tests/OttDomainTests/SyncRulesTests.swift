import Foundation
import Testing
import OttDomain

/// Mirrors clients/web/src/modules/chat/model/sync.test.ts, case for case.
@Suite struct SyncRulesTests {
    private func conversation(_ id: String) -> ConversationDto {
        ConversationDto(id: id, kind: .group, name: id, createdAt: "2026-09-28T00:00:00.000Z")
    }

    // MARK: foldSyncPage (FR-9.3)

    @Test func groupsItemsByConversationAsSentMessagesOrderedBySeq() {
        let result = SyncRules.foldSyncPage(SyncPageDto(
            items: [
                dto(id: "a2", conversationId: "a", clientMsgId: "ca2", seq: 12),
                dto(id: "b1", conversationId: "b", clientMsgId: "cb1", seq: 11),
                dto(id: "a1", conversationId: "a", clientMsgId: "ca1", seq: 10),
            ],
            nextSince: 12, hasMore: false
        ))
        #expect(result.keys.sorted() == ["a", "b"])
        #expect(result["a"]?.compactMap(\.sentMessage?.id) == ["a1", "a2"])
        #expect(result["b"]?.allSatisfy { $0.sentMessage != nil } == true)
    }

    @Test func keepsTheLaterStateWhenOnePageNamesTheSameMessageTwice() {
        let result = SyncRules.foldSyncPage(SyncPageDto(
            items: [
                dto(id: "m1", seq: 5, reactions: [ReactionSummaryDto(code: "heart", count: 1, mine: false)]),
                dto(id: "m1", seq: 5, body: "", retractedAt: "2026-09-28T01:00:00.000Z"),
            ],
            nextSince: 20, hasMore: false
        ))
        let messages = result["c1"]
        #expect(messages?.count == 1)
        #expect(messages?.first?.sentMessage?.body == "")
        #expect(messages?.first?.sentMessage?.retractedAt == "2026-09-28T01:00:00.000Z")
    }

    @Test func aChangedMessageReplacesItsCopyByIdOnceMergedIntoTheStore() {
        let current = MessageMerge.merge([], [sent(id: "m1", clientMsgId: "c-1", seq: 1), sent(id: "m2", clientMsgId: "c-2", seq: 2)])
        // m1 retracted while away; its change mark (30) is above every seq in the page: a change, not a gap.
        let update = SyncRules.foldSyncPage(SyncPageDto(
            items: [dto(id: "m1", clientMsgId: "c-1", seq: 1, body: "", retractedAt: "2026-09-28T01:00:00.000Z")],
            nextSince: 30, hasMore: false
        ))
        let result = MessageMerge.merge(current, update["c1"] ?? [])
        #expect(result.count == 2)
        #expect(result[0].sentMessage?.id == "m1")
        #expect(result[0].sentMessage?.body == "")
        #expect(result[0].sentMessage?.retractedAt == "2026-09-28T01:00:00.000Z")
        #expect(result[1].sentMessage?.id == "m2")
        #expect(result[1].sentMessage?.body == "hi")
    }

    @Test func resolvesAnInFlightSendingCopyWhenTheSyncBringsItsSentMessage() {
        let update = SyncRules.foldSyncPage(SyncPageDto(
            items: [dto(id: "m9", clientMsgId: "c-9", seq: 9)], nextSince: 9, hasMore: false
        ))
        #expect(MessageMerge.merge([sending(clientMsgId: "c-9")], update["c1"] ?? []) == [sent(id: "m9", clientMsgId: "c-9", seq: 9)])
    }

    @Test func anEmptyPageIsNoUpdatesAtAll() {
        #expect(SyncRules.foldSyncPage(SyncPageDto(items: [], nextSince: 7, hasMore: false)).isEmpty)
    }

    // MARK: seedCursor

    @Test func seedIsTheHighestSeqHeldAcrossEveryConversation() {
        #expect(SyncRules.seedCursor([[sent(seq: 4), sent(id: "m2", seq: 40)], [sent(id: "m3", seq: 12)]]) == 40)
    }

    @Test func seedIgnoresSendingCopies() {
        #expect(SyncRules.seedCursor([[sending(clientMsgId: "c-9"), sent(seq: 3)]]) == 3)
    }

    @Test func seedIsNilNeverZeroWhenNothingIsHeld() {
        #expect(SyncRules.seedCursor([]) == nil)
        #expect(SyncRules.seedCursor([[], []]) == nil)
        #expect(SyncRules.seedCursor(highestSeq: nil) == nil)
        #expect(SyncRules.seedCursor(highestSeq: 0) == nil)
        #expect(SyncRules.seedCursor(highestSeq: 7) == 7)
    }

    // MARK: shouldFetchNextPage

    @Test func asksAgainWhileHasMoreAndTheCursorMoved() {
        #expect(SyncRules.shouldFetchNextPage(since: 10, page: SyncPageDto(items: [], nextSince: 20, hasMore: true)))
    }

    @Test func stopsWhenHasMoreIsFalse() {
        #expect(!SyncRules.shouldFetchNextPage(since: 10, page: SyncPageDto(items: [], nextSince: 20, hasMore: false)))
    }

    @Test func stopsRatherThanSpinWhenHasMoreDidNotMoveTheCursor() {
        #expect(!SyncRules.shouldFetchNextPage(since: 10, page: SyncPageDto(items: [], nextSince: 10, hasMore: true)))
    }

    // MARK: conversationsToDrop (release #10 section 2.3)

    @Test func namesEveryHeldConversationTheListNoLongerHasOnce() {
        #expect(SyncRules.conversationsToDrop(held: ["a", "b", "c", "b"], listed: [conversation("a"), conversation("c")]) == ["b"])
    }

    @Test func dropsNothingWhenEveryHeldConversationIsStillListed() {
        #expect(SyncRules.conversationsToDrop(held: ["a"], listed: [conversation("a"), conversation("z")]).isEmpty)
    }
}

@Suite struct SocketFrameTests {
    private func decode(_ json: String) throws -> SocketFrame {
        try JSONDecoder().decode(SocketFrame.self, from: Data(json.utf8))
    }

    @Test func messageFrameCarriesTheSameDtoAsHTTP() throws {
        let frame = try decode("""
        {"type":"message","message":{"id":"m1","conversationId":"c1","senderId":"u1","senderDisplayName":null,"kind":"text","body":"hi","clientMsgId":"cm","seq":4,"createdAt":"2026-09-28T00:00:00.000Z"}}
        """)
        #expect(frame == .message(dto(id: "m1", conversationId: "c1", clientMsgId: "cm", seq: 4)))
    }

    @Test func reactionReadTypingAndPresenceFramesDecode() throws {
        #expect(try decode(#"{"type":"reaction","conversationId":"c1","messageId":"m1","reactions":[{"code":"heart","count":2,"mine":false}]}"#)
            == .reaction(conversationId: "c1", messageId: "m1", reactions: [ReactionSummaryDto(code: "heart", count: 2, mine: false)]))
        #expect(try decode(#"{"type":"read","conversationId":"c1","userId":"u2","lastReadSeq":9}"#)
            == .read(conversationId: "c1", userId: "u2", lastReadSeq: 9))
        #expect(try decode(#"{"type":"typing","conversationId":"c1","userId":"u2"}"#)
            == .typing(conversationId: "c1", userId: "u2"))
        #expect(try decode(#"{"type":"presence","userId":"u2","online":true}"#) == .presence(userId: "u2", online: true))
    }

    @Test func anUnknownTypeIsNotAnError() throws {
        #expect(try decode(#"{"type":"future-thing","x":1}"#) == .unknown(type: "future-thing"))
    }

    @Test func clientFramesEncodeToTheWireShape() throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        #expect(String(data: try encoder.encode(ClientFrame.heartbeat), encoding: .utf8) == #"{"type":"heartbeat"}"#)
        #expect(String(data: try encoder.encode(ClientFrame.typing(conversationId: "c1")), encoding: .utf8) == #"{"conversationId":"c1","type":"typing"}"#)
    }
}
