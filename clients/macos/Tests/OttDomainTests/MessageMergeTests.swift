import Foundation
import Testing
import OttDomain
import OttKernel

// Helpers shared by the merge and sync tests. Mirrors the builders at the top of
// clients/web/src/modules/chat/model/merge.test.ts and sync.test.ts.

func dto(
    id: String = "m1", conversationId: String = "c1", clientMsgId: String = "client-1", seq: Int = 1,
    body: String = "hi", reactions: [ReactionSummaryDto]? = nil, retractedAt: String? = nil
) -> MessageDto {
    MessageDto(
        id: id, conversationId: conversationId, senderId: "u1", kind: .text, body: body, clientMsgId: clientMsgId,
        seq: seq, createdAt: "2026-09-28T00:00:00.000Z", reactions: reactions, retractedAt: retractedAt
    )
}

func sent(
    id: String = "m1", conversationId: String = "c1", clientMsgId: String = "client-1", seq: Int = 1,
    body: String = "hi", reactions: [ReactionSummaryDto]? = nil, retractedAt: String? = nil
) -> ChatMessage {
    ChatMessage(sent: dto(id: id, conversationId: conversationId, clientMsgId: clientMsgId, seq: seq, body: body, reactions: reactions, retractedAt: retractedAt))
}

func sending(clientMsgId: String = "client-1", createdAt: String = "2026-09-28T00:00:00.000Z") -> ChatMessage {
    ChatMessage(pendingClientMsgId: clientMsgId, conversationId: "c1", senderId: "u1", body: "hi", createdAt: createdAt)
}

@Suite struct MessageMergeTests {
    @Test func addsANewMessageToAnEmptyList() {
        #expect(MessageMerge.merge([], [sent()]) == [sent()])
    }

    // a retract is final: a stale copy cannot bring the body back

    @Test func aStaleCopyNeverUndoesARetract() {
        let retracted = sent(body: "", retractedAt: "2026-09-28T00:05:00.000Z")
        let result = MessageMerge.merge([retracted], [sent(body: "secret")])
        #expect(result == [retracted])
    }

    @Test func aRetractStillReplacesTheLiveCopy() {
        let retracted = sent(body: "", retractedAt: "2026-09-28T00:05:00.000Z")
        #expect(MessageMerge.merge([sent(body: "secret")], [retracted]) == [retracted])
    }

    // order (FR-3.3): server-assigned seq, never arrival order

    @Test func sortsSentMessagesBySeqNotArrival() {
        let result = MessageMerge.merge([], [sent(id: "m1", clientMsgId: "c1", seq: 5), sent(id: "m2", clientMsgId: "c2", seq: 2)])
        #expect(result.compactMap(\.seq) == [2, 5])
    }

    @Test func aSendingMessageSortsAfterEverySentOne() {
        let optimistic = sending(clientMsgId: "c-mine")
        let older = sent(id: "m1", clientMsgId: "c1", seq: 1)
        #expect(MessageMerge.merge([optimistic], [older]) == [older, optimistic])
    }

    @Test func sendingMessagesSortByCreatedAt() {
        let later = sending(clientMsgId: "b", createdAt: "2026-09-28T00:00:02.000Z")
        let earlier = sending(clientMsgId: "a", createdAt: "2026-09-28T00:00:01.000Z")
        #expect(MessageMerge.merge([later], [earlier]) == [earlier, later])
    }

    // resend (FR-3.8): the server returns the existing message, the client must not show it twice

    @Test func theSentMessageReplacesTheSendingCopyWithTheSameClientMsgId() {
        let acked = sent(id: "m1", clientMsgId: "client-1", seq: 3)
        #expect(MessageMerge.merge([sending(clientMsgId: "client-1")], [acked]) == [acked])
    }

    @Test func staysOneCopyWhenTheSameAckIsMergedAgain() {
        let acked = sent(id: "m1", clientMsgId: "client-1", seq: 3)
        let already = MessageMerge.merge([], [acked])
        #expect(MessageMerge.merge(already, [acked]) == [acked])
    }

    // release #4: the socket re-announcing a send that is still in flight

    @Test func dropsALateSendingFrameWhoseClientMsgIdAlreadyHasASentCopy() {
        let acked = sent(id: "m1", clientMsgId: "client-1", seq: 3)
        let current = MessageMerge.merge([], [acked])
        #expect(MessageMerge.merge(current, [sending(clientMsgId: "client-1")]) == [acked])
    }

    @Test func stillShowsAnUnrelatedSendingMessage() {
        let acked = sent(id: "m1", clientMsgId: "client-1", seq: 3)
        let current = MessageMerge.merge([], [acked])
        let inFlight = sending(clientMsgId: "client-2")
        #expect(MessageMerge.merge(current, [inFlight]) == [acked, inFlight])
    }

    // duplicate transport: the same message reaching the client twice

    @Test func collapsesToOneCopyWhenTheSameSentMessageIsMergedTwiceById() {
        let message = sent(id: "m1", clientMsgId: "client-1", seq: 3)
        #expect(MessageMerge.merge(MessageMerge.merge([], [message]), [message]) == [message])
    }

    @Test func keepsTwoDifferentMessagesApart() {
        let first = sent(id: "m1", clientMsgId: "client-1", seq: 1)
        let second = sent(id: "m2", clientMsgId: "client-2", seq: 2)
        #expect(MessageMerge.merge([first], [second]) == [first, second])
    }

    // release #7: a reaction update comes back whole and replaces the entry in place

    @Test func aChangedMessageReplacesItsCopyInPlace() {
        let original = sent(id: "m1", clientMsgId: "client-1", seq: 3)
        let current = MessageMerge.merge([], [original])
        let reacted = sent(id: "m1", clientMsgId: "client-1", seq: 3, reactions: [ReactionSummaryDto(code: "heart", count: 1, mine: true)])
        let result = MessageMerge.merge(current, [reacted])
        #expect(result == [reacted])
    }

    // beyond the web tests: ties keep arrival order (the web relies on a stable sort)

    @Test func equalSeqKeepsInsertionOrder() {
        let a = sent(id: "a", clientMsgId: "ca", seq: 1)
        let b = sent(id: "b", clientMsgId: "cb", seq: 1)
        #expect(MessageMerge.merge([a], [b]) == [a, b])
        #expect(MessageMerge.merge([b], [a]) == [b, a])
    }

    @Test func highestKnownSeqIgnoresSendingCopies() {
        #expect(MessageMerge.highestKnownSeq([sending(), sent(id: "m3", seq: 3), sent(id: "m2", seq: 2)]) == 3)
        #expect(MessageMerge.highestKnownSeq([sending()]) == 0)
        #expect(MessageMerge.highestKnownSeq([]) == 0)
    }
}
