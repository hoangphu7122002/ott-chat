import Foundation
@testable import OttApplication
import OttDomain
import OttKernel
import Testing

final class FakePollPort: PollAPIPort, @unchecked Sendable {
    private let lock = NSLock()
    var voteResult: Result<PollDto, APIError> = .failure(.invalidResponse)
    var closeResult: Result<PollDto, APIError> = .failure(.invalidResponse)
    private var _votes: [[String]] = []
    private var _closes = 0
    var votes: [[String]] { lock.withLock { _votes } }
    var closes: Int { lock.withLock { _closes } }

    func votePoll(conversationId: String, messageId: String, optionIds: [String]) async throws -> PollDto {
        lock.withLock { _votes.append(optionIds) }
        return try voteResult.get()
    }
    func closePoll(conversationId: String, messageId: String) async throws -> PollDto {
        lock.withLock { _closes += 1 }
        return try closeResult.get()
    }
}

final class FakePreviewPort: LinkPreviewAPIPort, @unchecked Sendable {
    private let lock = NSLock()
    var results: [String: Result<LinkPreviewDto?, APIError>] = [:]
    private var _calls: [String] = []
    var calls: [String] { lock.withLock { _calls } }
    func linkPreview(url: String) async throws -> LinkPreviewDto? {
        lock.withLock { _calls.append(url) }
        return try (results[url] ?? .success(nil)).get()
    }
}

private func pollOption(_ id: String, _ count: Int, mine: Bool = false) -> PollOptionDto {
    PollOptionDto(id: id, text: id, count: count, mine: mine, voterIds: [])
}

private func pollDto(seq: Int = 1, sender: String = "me", mine: String? = nil, closedAt: String? = nil, multiple: Bool = false) -> MessageDto {
    MessageDto(
        id: "m\(seq)", conversationId: "c1", senderId: sender, kind: .poll, body: "Lunch?", clientMsgId: "cm\(seq)", seq: seq,
        createdAt: "2026-10-19T09:00:00.000Z",
        poll: PollDto(
            multiple: multiple, anonymous: false, closedAt: closedAt,
            options: [pollOption("o1", 1, mine: mine == "o1"), pollOption("o2", 0, mine: mine == "o2")],
            voterCount: mine == nil ? 0 : 1
        )
    )
}

@MainActor
@Suite struct PollStoreTests {
    private let port = FakeChatPort()
    private let polls = FakePollPort()

    private func openStore(_ message: MessageDto) async -> ThreadStore {
        port.pages[nil] = MessagePageDto(items: [message], nextBeforeSeq: nil)
        let store = ThreadStore(conversationId: "c1", myUserId: "me", chat: port, polls: polls)
        await store.open()
        return store
    }

    @Test func voteIsOptimisticThenTakesTheServersTally() async {
        let store = await openStore(pollDto())
        let server = PollDto(multiple: false, anonymous: false, options: [pollOption("o1", 1), pollOption("o2", 5, mine: true)], voterCount: 6)
        polls.voteResult = .success(server)
        await store.vote(clientMsgId: "cm1", optionId: "o2")
        #expect(polls.votes == [["o2"]])
        #expect(store.messages.first?.poll == server)
    }

    @Test func tappingAnotherOptionReplacesAndOwnOptionWithdraws() async {
        let store = await openStore(pollDto(mine: "o1"))
        polls.voteResult = .failure(.transport("x"))
        await store.vote(clientMsgId: "cm1", optionId: "o2")
        await store.vote(clientMsgId: "cm1", optionId: "o1")
        #expect(polls.votes == [["o2"], []])
    }

    @Test func multipleChoiceSendsTheWholeSet() async {
        let store = await openStore(pollDto(mine: "o1", multiple: true))
        polls.voteResult = .failure(.transport("x"))
        await store.vote(clientMsgId: "cm1", optionId: "o2")
        #expect(polls.votes == [["o1", "o2"]])
    }

    @Test func failedVoteRollsBackAndReports() async {
        let before = pollDto(mine: "o1")
        let store = await openStore(before)
        polls.voteResult = .failure(.transport("offline"))
        await store.vote(clientMsgId: "cm1", optionId: "o2")
        #expect(store.messages.first?.poll == before.poll)
        #expect(store.actionError != nil)
    }

    @Test func closedPollRefusesVotes() async {
        let store = await openStore(pollDto(closedAt: "2026-10-19T09:30:00.000Z"))
        await store.vote(clientMsgId: "cm1", optionId: "o1")
        #expect(polls.votes.isEmpty)
    }

    @Test func aPollFrameReplacesThePollAndUnknownMessageIsANoOp() async {
        let store = await openStore(pollDto())
        let frame = PollDto(multiple: false, anonymous: false, options: [pollOption("o1", 3), pollOption("o2", 4)], voterCount: 7)
        store.ingestPoll(messageId: "m1", poll: frame)
        #expect(store.messages.first?.poll == frame)
        store.ingestPoll(messageId: "nope", poll: frame)
        #expect(store.messages.count == 1)
    }

    @Test func onlyTheCreatorClosesAndTheAnswerReplacesThePoll() async {
        let mine = await openStore(pollDto(sender: "me"))
        let closed = PollDto(multiple: false, anonymous: false, closedAt: "2026-10-19T09:30:00.000Z", options: [pollOption("o1", 1), pollOption("o2", 0)], voterCount: 1)
        polls.closeResult = .success(closed)
        await mine.closePoll(clientMsgId: "cm1")
        #expect(polls.closes == 1)
        #expect(mine.messages.first?.poll == closed)

        let theirs = await openStore(pollDto(sender: "other"))
        await theirs.closePoll(clientMsgId: "cm1")
        #expect(polls.closes == 1)
    }

    @Test func createPollSendsKindPollWithTheOptions() async {
        let store = ThreadStore(conversationId: "c1", myUserId: "me", chat: port, polls: polls)
        #expect(await store.createPoll(question: " Lunch? ", options: ["Pho", "Bun"], anonymous: true))
        let sent = port.sent.last
        #expect(sent?.kind == .poll && sent?.body == "Lunch?")
        #expect(sent?.poll?.options == ["Pho", "Bun"] && sent?.poll?.anonymous == true && sent?.poll?.multiple == nil)
        #expect(!(await store.createPoll(question: "Q", options: ["only"])))
    }
}

@MainActor
@Suite struct LinkPreviewStoreTests {
    private let card = LinkPreviewDto(url: "https://e.com/", host: "e.com", title: "T", description: "D")

    @Test func looksUpOnceAndCaches() async {
        let port = FakePreviewPort()
        port.results["https://e.com"] = .success(card)
        let store = LinkPreviewStore(port: port)
        await store.load("https://e.com")
        await store.load("https://e.com")
        #expect(port.calls == ["https://e.com"])
        #expect(store.card(for: "https://e.com") == card)
    }

    @Test func nilAnswerIsCachedAndNotRetried() async {
        let port = FakePreviewPort()
        let store = LinkPreviewStore(port: port)
        await store.load("https://none.example")
        await store.load("https://none.example")
        #expect(port.calls.count == 1)
        #expect(store.card(for: "https://none.example") == nil)
        #expect(store.entries["https://none.example"] == LinkPreviewStore.Entry.none)
    }

    @Test func failureIsTreatedAsNoCardAndNotRetried() async {
        let port = FakePreviewPort()
        port.results["https://bad.example"] = .failure(.transport("x"))
        let store = LinkPreviewStore(port: port)
        await store.load("https://bad.example")
        await store.load("https://bad.example")
        #expect(port.calls.count == 1)
        #expect(store.card(for: "https://bad.example") == nil)
    }

    @Test func resetForgetsEverything() async {
        let port = FakePreviewPort()
        let store = LinkPreviewStore(port: port)
        await store.load("https://e.com")
        store.reset()
        await store.load("https://e.com")
        #expect(port.calls.count == 2)
    }
}
