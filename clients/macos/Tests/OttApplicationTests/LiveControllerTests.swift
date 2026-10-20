import Foundation
import Testing
@testable import OttApplication
import OttDomain
import OttKernel

@MainActor
@Suite struct LiveControllerTests {
    private let realtime = FakeRealtime()
    private let signals = FakeSignals()
    private let cache = FakeCache()
    private let chat = FakeChatAPI()
    private let socket: SocketStore
    private let sync: SyncStore
    private let live: LiveController

    init() {
        socket = SocketStore(
            realtime: realtime, tokenProvider: FakeTokenProvider(), signals: signals,
            sleeper: FakeSleeper(), random: { 0 }, heartbeatInterval: nil
        )
        sync = SyncStore(chat: chat, cache: cache)
        live = LiveController(socket: socket, sync: sync, cache: cache)
    }

    @Test func beginOpensTheUsersCacheStartsTheSocketAndSyncs() async {
        cache.seed(cursor: 10)
        await live.begin(userId: "user-1")
        #expect(cache.openUser == "user-1")
        #expect(live.activeUserId == "user-1")
        #expect(chat.syncCalls == [10])
        #expect(await waitUntil { realtime.connectTokens == ["tok-1"] })
    }

    @Test func beginIsIdempotentPerUser() async {
        await live.begin(userId: "user-1")
        await live.begin(userId: "user-1")
        #expect(cache.log.filter { $0.hasPrefix("open:") } == ["open:user-1"])
    }

    @Test func aReconnectSyncsButTheFirstOpenDoesNot() async {
        var opens: [Bool] = []
        socket.addEventHandler { if case let .opened(isReconnect) = $0 { opens.append(isReconnect) } }
        cache.seed(cursor: 10)
        await live.begin(userId: "user-1")
        #expect(chat.syncCalls.count == 1)

        realtime.emit(.opened)
        // Handlers run in registration order: once the event is seen here, LiveController has seen it too.
        #expect(await yieldUntil { opens == [false] })
        #expect(chat.syncCalls.count == 1)

        // Closed and networkUp travel on separate streams: wait for the backoff before the signal.
        realtime.emit(.closed(reason: nil))
        #expect(await yieldUntil { socket.state == .backoff(attempt: 0) })
        signals.emit(.networkUp)
        #expect(await yieldUntil { realtime.connectTokens.count == 2 })
        realtime.emit(.opened)
        #expect(await yieldUntil { chat.syncCalls.count == 2 })
        #expect(opens == [false, true])
    }

    @Test func activationSyncs() async {
        cache.seed(cursor: 10)
        await live.begin(userId: "user-1")
        realtime.emit(.opened)
        _ = await waitUntil { socket.state == .open }
        signals.emit(.activated)
        #expect(await waitUntil { chat.syncCalls.count == 2 })
    }

    @Test func aMessageFrameIsWrittenThrough() async {
        await live.begin(userId: "user-1")
        realtime.emit(.opened)
        _ = await waitUntil { socket.state == .open }
        realtime.emit(.frame(.message(message("m5", in: "c9", seq: 5))))
        #expect(await waitUntil { cache.storedMessages("c9").map(\.id) == ["m5"] })
    }

    @Test func signOutStopsEverythingThenWipesThatUsersFile() async {
        cache.seed(cursor: 10)
        await live.begin(userId: "user-1")
        realtime.emit(.opened)
        _ = await waitUntil { socket.state == .open }

        await live.signOut()

        #expect(socket.state == .disconnected)
        #expect(realtime.disconnects >= 1)
        #expect(cache.wiped == ["user-1"])
        #expect(live.activeUserId == nil)
        #expect(Array(cache.log.suffix(2)) == ["close", "wipe:user-1"])

        // A late sync request after sign-out does nothing.
        await sync.request()
        #expect(chat.syncCalls.count == 1)
    }

    @Test func signOutWithNoUserIsHarmless() async {
        await live.signOut()
        #expect(cache.wiped.isEmpty)
    }

    @Test func writeThroughAndHydration() async {
        await live.begin(userId: "user-1")
        await live.remember(conversations: [conversation("a")], for: "user-1")
        await live.remember(messages: [message("m1", in: "a", seq: 1)], conversationId: "a", for: "user-1")
        #expect(await live.cachedConversations(for: "user-1").map(\.id) == ["a"])
        #expect(await live.cachedMessages(conversationId: "a", for: "user-1").map(\.id) == ["m1"])
    }

    @Test func aPreviousUsersLateAnswerNeverReachesTheNextUsersCache() async {
        await live.begin(userId: "user-1")
        await live.signOut()
        await live.begin(userId: "user-2")
        await live.remember(conversations: [conversation("a")], for: "user-1")
        await live.remember(messages: [message("m1", in: "a", seq: 1)], conversationId: "a", for: "user-1")
        #expect(cache.storedMessages("a").isEmpty)
        #expect(!cache.log.contains { $0.hasPrefix("conversations:") })
        #expect(await live.cachedConversations(for: "user-1").isEmpty)
        #expect(await live.cachedMessages(conversationId: "a", for: "user-1").isEmpty)
    }

    @Test func aRemovedHandlerHearsNothingMore() async {
        var heard = 0
        let token = socket.addEventHandler { _ in heard += 1 }
        await live.begin(userId: "user-1")
        realtime.emit(.opened)
        #expect(await waitUntil { heard == 1 })
        socket.removeEventHandler(token)
        realtime.emit(.frame(.message(message("m5", in: "c9", seq: 5))))
        #expect(await waitUntil { cache.storedMessages("c9").count == 1 })
        #expect(heard == 1)
    }

    // The composition root wires `bind` and the sign-out hook; this runs both against a real SessionStore.

    @Test func theSessionDrivesBeginAndTheSignOutHookWipes() async {
        let tokenStore = FakeTokenStore()
        let auth = FakeAuth()
        auth.onSignIn = { _, _ in makeTokens(userId: "user-7") }
        let session = SessionStore(gateway: FakeGateway(auth: auth, tokenStore: tokenStore), auth: auth, tokenStore: tokenStore)
        session.addSignOutHook { [live] in await live.signOut() }
        live.bind(to: session)

        await session.signIn(email: "an@example.com", password: "pw")
        #expect(await waitUntil { cache.openUser == "user-7" })
        #expect(await waitUntil { realtime.connectTokens.count == 1 })

        await session.signOut()
        #expect(cache.wiped == ["user-7"])
        #expect(socket.state == .disconnected)
        #expect(session.state == .signedOut)
    }
}
