import Foundation
import Testing
import OttDomain

@Suite struct PollTests {
    private let pollJSON = """
    {"id":"m1","conversationId":"c1","senderId":"u1","kind":"poll","body":"Lunch?","clientMsgId":"cm1","seq":3,
     "createdAt":"2026-10-19T08:00:00.000Z",
     "poll":{"multiple":false,"anonymous":false,"closesAt":"2026-10-20T08:00:00.000Z","voterCount":2,
       "options":[{"id":"o1","text":"Pho","count":2,"mine":true,"voterIds":["u1","u2"]},
                  {"id":"o2","text":"Bun","count":0,"mine":false,"voterIds":[]}]}}
    """

    private func decodeMessage(_ json: String) throws -> MessageDto {
        try JSONDecoder().decode(MessageDto.self, from: Data(json.utf8))
    }

    @Test func pollMessageDecodes() throws {
        let message = try decodeMessage(pollJSON)
        #expect(message.kind == .poll)
        let poll = try #require(message.poll)
        #expect(poll.options.map(\.id) == ["o1", "o2"])
        #expect(poll.options[0].voterIds == ["u1", "u2"])
        #expect(poll.myChoice == ["o1"])
        #expect(poll.voterCount == 2)
        #expect(poll.closedAt == nil)
        let again = try JSONDecoder().decode(MessageDto.self, from: JSONEncoder().encode(message))
        #expect(again == message)
    }

    @Test func anonymousPollHasNoVoterIds() throws {
        let json = """
        {"id":"m2","conversationId":"c1","senderId":"u1","kind":"poll","body":"Q","clientMsgId":"cm2","seq":4,
         "createdAt":"2026-10-19T08:00:00.000Z",
         "poll":{"multiple":true,"anonymous":true,"closedAt":"2026-10-19T09:00:00.000Z","voterCount":1,
           "options":[{"id":"o1","text":"A","count":1,"mine":true},{"id":"o2","text":"B","count":1,"mine":false}]}}
        """
        let poll = try #require(try decodeMessage(json).poll)
        #expect(poll.anonymous && poll.multiple)
        #expect(poll.options.allSatisfy { $0.voterIds == nil })
        #expect(poll.voterCount == 1)
        let reencoded = String(decoding: try JSONEncoder().encode(poll), as: UTF8.self)
        #expect(!reencoded.contains("voterIds"))
    }

    @Test func unknownKindStaysNeutralAndPollIsKnown() throws {
        let unknown = try decodeMessage(#"{"id":"m","conversationId":"c","senderId":"u","kind":"hologram","body":"","clientMsgId":"x","seq":1,"createdAt":"2026-10-19T08:00:00.000Z"}"#)
        #expect(unknown.kind == .unknown("hologram"))
        #expect(unknown.poll == nil)
        #expect(MessageKind(wire: "poll") == .poll)
    }

    @Test func isClosedFollowsBothTimestamps() throws {
        let opts = [PollOptionDto(id: "o1", text: "A", count: 0, mine: false)]
        let now = try #require(ISO8601DateFormatter().date(from: "2026-10-19T12:00:00Z"))
        #expect(!PollDto(multiple: false, anonymous: false, options: opts, voterCount: 0).isClosed(at: now))
        #expect(PollDto(multiple: false, anonymous: false, closedAt: "2026-10-19T11:00:00.000Z", options: opts, voterCount: 0).isClosed(at: now))
        #expect(!PollDto(multiple: false, anonymous: false, closesAt: "2026-10-19T12:00:01.000Z", options: opts, voterCount: 0).isClosed(at: now))
        #expect(PollDto(multiple: false, anonymous: false, closesAt: "2026-10-19T12:00:00.000Z", options: opts, voterCount: 0).isClosed(at: now))
    }

    @Test func pollFrameDecodes() throws {
        let json = #"{"type":"poll","conversationId":"c1","messageId":"m1","poll":{"multiple":false,"anonymous":false,"voterCount":1,"options":[{"id":"o1","text":"A","count":1,"mine":true}]}}"#
        let frame = try JSONDecoder().decode(SocketFrame.self, from: Data(json.utf8))
        guard case let .poll(conversationId, messageId, poll) = frame else { Issue.record("not a poll frame"); return }
        #expect(conversationId == "c1" && messageId == "m1")
        #expect(poll.voterCount == 1)
    }

    @Test func voteRequestEncoding() throws {
        let data = try JSONEncoder().encode(VotePollRequest(optionIds: ["o1", "o3"]))
        #expect(String(decoding: data, as: UTF8.self) == #"{"optionIds":["o1","o3"]}"#)
        #expect(String(decoding: try JSONEncoder().encode(VotePollRequest(optionIds: [])), as: UTF8.self) == #"{"optionIds":[]}"#)
    }

    @Test func createPollRequestEncoding() throws {
        let request = SendMessageRequest(
            kind: .poll, body: "Lunch?", clientMsgId: "cm",
            poll: CreatePollRequest(options: ["Pho", "Bun"], anonymous: true, closesAt: "2026-10-20T08:00:00.000Z")
        )
        let object = try #require(try JSONSerialization.jsonObject(with: JSONEncoder().encode(request)) as? [String: Any])
        #expect(object["kind"] as? String == "poll")
        let poll = try #require(object["poll"] as? [String: Any])
        #expect(poll["options"] as? [String] == ["Pho", "Bun"])
        #expect(poll["anonymous"] as? Bool == true)
        #expect(poll["multiple"] == nil)
        #expect(poll["closesAt"] as? String == "2026-10-20T08:00:00.000Z")
    }

    // MARK: Rules

    private func poll(multiple: Bool, mine: Set<String> = []) -> PollDto {
        let counts = ["o1": 2, "o2": 1, "o3": 0]
        let options = ["o1", "o2", "o3"].map {
            PollOptionDto(id: $0, text: $0, count: counts[$0]!, mine: mine.contains($0), voterIds: mine.contains($0) ? ["me", "x"] : ["x"])
        }
        return PollDto(multiple: multiple, anonymous: false, options: options, voterCount: 3)
    }

    @Test func singleChoiceReplacesAndWithdraws() {
        let p = poll(multiple: false, mine: ["o1"])
        #expect(PollRules.choice(after: "o2", in: p) == ["o2"])
        #expect(PollRules.choice(after: "o1", in: p) == [])
        #expect(PollRules.choice(after: "o3", in: poll(multiple: false)) == ["o3"])
    }

    @Test func multipleChoiceToggles() {
        let p = poll(multiple: true, mine: ["o1"])
        #expect(PollRules.choice(after: "o3", in: p) == ["o1", "o3"])
        #expect(PollRules.choice(after: "o1", in: p) == [])
    }

    @Test func applyingMovesCountsAndVoterCount() {
        let p = poll(multiple: false, mine: ["o1"])
        let moved = PollRules.applying(choice: ["o2"], to: p, userId: "me")
        #expect(moved.options.map(\.count) == [1, 2, 0])
        #expect(moved.myChoice == ["o2"])
        #expect(moved.voterCount == 3)
        #expect(moved.options[0].voterIds == ["x"])
        #expect(moved.options[1].voterIds == ["x", "me"])
        let withdrawn = PollRules.applying(choice: [], to: p, userId: "me")
        #expect(withdrawn.voterCount == 2)
        #expect(withdrawn.options.map(\.count) == [1, 1, 0])
        let first = PollRules.applying(choice: ["o3"], to: poll(multiple: false), userId: "me")
        #expect(first.voterCount == 4)
    }

    @Test func createValidation() {
        #expect(PollRules.validate(question: "Q", options: ["a", "b"]))
        #expect(!PollRules.validate(question: " ", options: ["a", "b"]))
        #expect(!PollRules.validate(question: "Q", options: ["a"]))
        #expect(!PollRules.validate(question: "Q", options: ["a", "a"]))
        #expect(!PollRules.validate(question: "Q", options: ["a", " "]))
        #expect(!PollRules.validate(question: "Q", options: (1...11).map(String.init)))
    }
}

@Suite struct LinkExtractorTests {
    @Test func findsTheFirstHttpURL() {
        #expect(LinkExtractor.firstURL(in: "see https://example.com/a?b=1 and http://other.org") == "https://example.com/a?b=1")
        #expect(LinkExtractor.firstURL(in: "HTTP://EXAMPLE.com") == "HTTP://EXAMPLE.com")
    }

    @Test func trimsTrailingPunctuation() {
        #expect(LinkExtractor.firstURL(in: "go to https://example.com/x.") == "https://example.com/x")
        #expect(LinkExtractor.firstURL(in: "(https://example.com/x)") == "https://example.com/x")
        #expect(LinkExtractor.firstURL(in: "https://en.wikipedia.org/wiki/Foo_(bar) ok") == "https://en.wikipedia.org/wiki/Foo_(bar)")
        #expect(LinkExtractor.firstURL(in: "\"https://example.com\", yes") == "https://example.com")
    }

    @Test func ignoresNonHttpAndMissing() {
        #expect(LinkExtractor.firstURL(in: "no link here") == nil)
        #expect(LinkExtractor.firstURL(in: "ftp://example.com file:///etc/passwd javascript:alert(1)") == nil)
        #expect(LinkExtractor.firstURL(in: "https:// broken") == nil)
        #expect(LinkExtractor.firstURL(in: "") == nil)
    }

    @Test func tooLongIsRefusedAndNextIsTried() {
        let long = "https://example.com/" + String(repeating: "a", count: 2100)
        #expect(LinkExtractor.firstURL(in: long) == nil)
        #expect(LinkExtractor.firstURL(in: "\(long) https://ok.example") == "https://ok.example")
    }

    @Test func onlySentTextMessagesGetACard() {
        let at = "2026-10-19T08:00:00.000Z"
        let sent = ChatMessage(sent: MessageDto(id: "m", conversationId: "c", senderId: "u", kind: .text, body: "https://example.com", clientMsgId: "x", seq: 1, createdAt: at))
        #expect(LinkExtractor.previewURL(for: sent) == "https://example.com")
        let retracted = ChatMessage(sent: MessageDto(id: "m", conversationId: "c", senderId: "u", kind: .text, body: "https://example.com", clientMsgId: "x", seq: 1, createdAt: at, retractedAt: at))
        #expect(LinkExtractor.previewURL(for: retracted) == nil)
        let poll = ChatMessage(sent: MessageDto(id: "m", conversationId: "c", senderId: "u", kind: .poll, body: "https://example.com", clientMsgId: "x", seq: 1, createdAt: at))
        #expect(LinkExtractor.previewURL(for: poll) == nil)
        let pending = ChatMessage(pendingClientMsgId: "p", conversationId: "c", senderId: "u", body: "https://example.com", createdAt: at)
        #expect(LinkExtractor.previewURL(for: pending) == nil)
    }

    @Test func previewResponseAcceptsNull() throws {
        let none = try JSONDecoder().decode(LinkPreviewResponse.self, from: Data(#"{"preview":null}"#.utf8))
        #expect(none.preview == nil)
        let some = try JSONDecoder().decode(LinkPreviewResponse.self, from: Data(#"{"preview":{"url":"https://e.com","host":"e.com","title":"T"}}"#.utf8))
        #expect(some.preview?.title == "T" && some.preview?.description == nil)
    }
}
