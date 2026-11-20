import Foundation
import Testing
import OttDomain
import OttKernel
@testable import OttApplication

/// FR-3.10, D-181: friends online, pulled once and kept current by `presence` frames.
@MainActor
@Suite struct FriendsOnlineStoreTests {
    private func contact(_ id: String, _ name: String?) -> ContactDto {
        ContactDto(contactId: id, displayName: name, avatarUrl: nil, createdAt: "2026-01-01T00:00:00.000Z")
    }

    @MainActor private final class Rig {
        let chat = FakeChatPort()
        let people = FakePeople()
        let sleeper = FakeSleeper()
        /// Whether the app is the active one; the store reads it through its `isActive` closure.
        final class Flag { var on = true }
        let flag = Flag()
        var active: Bool {
            get { flag.on }
            set { flag.on = newValue }
        }
        let store: FriendsOnlineStore

        init() {
            people.contactList = [
                ContactDto(contactId: "an", displayName: "An", avatarUrl: nil, createdAt: "x"),
                ContactDto(contactId: "binh", displayName: "Bình", avatarUrl: nil, createdAt: "x"),
                ContactDto(contactId: "chi", displayName: "Chi", avatarUrl: nil, createdAt: "x"),
                ContactDto(contactId: "dung", displayName: "Dũng", avatarUrl: nil, createdAt: "x"),
            ]
            let flag = flag
            store = FriendsOnlineStore(chat: chat, people: people, sleeper: sleeper, isActive: { flag.on })
        }
    }

    @Test func aPullListsOnlyWhatTheServerSaidOnlineByNameAToZ() async {
        let rig = Rig()
        rig.chat.friendsOnlineResult = .success(FriendsOnlineDto(online: ["chi", "an"]))

        await rig.store.refresh()

        #expect(rig.store.state == .loaded)
        #expect(rig.store.friends == [OnlineFriend(id: "an", displayName: "An"), OnlineFriend(id: "chi", displayName: "Chi")])
    }

    @Test func accentsAndCaseDoNotBreakTheOrder() async {
        let rig = Rig()
        rig.chat.friendsOnlineResult = .success(FriendsOnlineDto(online: ["dung", "binh"]))

        await rig.store.refresh()

        #expect(rig.store.friends.map(\.displayName) == ["Bình", "Dũng"])
    }

    @Test func aFrameAddsAndRemovesAndTheSameFrameTwiceChangesNothing() async {
        let rig = Rig()
        rig.chat.friendsOnlineResult = .success(FriendsOnlineDto(online: ["an"]))
        await rig.store.refresh()

        rig.store.apply(userId: "binh", online: true)
        rig.store.apply(userId: "binh", online: true)
        #expect(rig.store.friends.map(\.id) == ["an", "binh"])

        rig.store.apply(userId: "an", online: false)
        rig.store.apply(userId: "an", online: false)
        #expect(rig.store.friends.map(\.id) == ["binh"])
    }

    @Test func aFrameBeforeTheFirstPullIsDroppedSoOneFrameNeverInventsAList() {
        let rig = Rig()

        rig.store.apply(userId: "an", online: true)

        #expect(rig.store.friends.isEmpty)
        #expect(rig.store.state == .idle)
    }

    @Test func aFriendWithNoNameInTheContactsIsStillShownAsOnline() async {
        let rig = Rig()
        rig.chat.friendsOnlineResult = .success(FriendsOnlineDto(online: ["new-friend"]))

        await rig.store.refresh()

        #expect(rig.store.friends == [OnlineFriend(id: "new-friend", displayName: "Unknown")])
    }

    @Test func aFirstPullThatFailsIsFailedAndALaterOneThatFailsKeepsTheList() async {
        let rig = Rig()
        rig.chat.friendsOnlineResult = .failure(.invalidResponse)
        await rig.store.refresh()
        #expect(rig.store.state == .failed)

        rig.chat.friendsOnlineResult = .success(FriendsOnlineDto(online: ["an"]))
        await rig.store.refresh()
        rig.chat.friendsOnlineResult = .failure(.invalidResponse)
        await rig.store.refresh()

        #expect(rig.store.state == .loaded)
        #expect(rig.store.friends.map(\.id) == ["an"])
    }

    @Test func aFailingContactsReadDoesNotFailTheOnlineList() async {
        let rig = Rig()
        rig.people.contactList = nil // contacts() throws
        rig.chat.friendsOnlineResult = .success(FriendsOnlineDto(online: ["an"]))

        await rig.store.refresh()

        #expect(rig.store.state == .loaded)
        #expect(rig.store.friends.map(\.id) == ["an"])
    }

    // MARK: the 60-second safety net

    @Test func startPullsAtOnceThenEverySixtySecondsWhileTheAppIsActive() async {
        let rig = Rig()
        rig.store.start()
        #expect(await waitUntil { rig.chat.friendsOnlineCalls == 1 })
        #expect(await waitUntil { rig.sleeper.pending == 1 })
        #expect(rig.sleeper.durations == [.seconds(60)])

        rig.sleeper.fire()
        #expect(await waitUntil { rig.chat.friendsOnlineCalls == 2 })
        #expect(await waitUntil { rig.sleeper.pending == 1 })

        rig.sleeper.fire()
        #expect(await waitUntil { rig.chat.friendsOnlineCalls == 3 })
        rig.store.stop()
    }

    @Test func theTimerAsksForNothingWhileTheAppIsInactiveAndStartsAgainOnceItIsActive() async {
        let rig = Rig()
        rig.active = false
        rig.store.start()
        #expect(await waitUntil { rig.chat.friendsOnlineCalls == 1 })
        #expect(await waitUntil { rig.sleeper.pending == 1 })

        rig.sleeper.fire() // a minute passes while inactive
        #expect(await waitUntil { rig.sleeper.durations.count == 2 })
        #expect(rig.chat.friendsOnlineCalls == 1) // no request

        rig.active = true
        rig.sleeper.fire()
        #expect(await waitUntil { rig.chat.friendsOnlineCalls == 2 })
        rig.store.stop()
    }

    @Test func stopCancelsTheTimerAndStartIsIdempotent() async {
        let rig = Rig()
        rig.store.start(); rig.store.start()
        #expect(await waitUntil { rig.sleeper.pending == 1 })
        #expect(rig.chat.friendsOnlineCalls == 1)

        rig.store.stop()

        #expect(await waitUntil { rig.sleeper.pending == 0 })
    }

    // MARK: the socket

    @MainActor private final class SocketRig {
        let realtime = FakeRealtime()
        let signals = FakeSignals()
        let socket: SocketStore
        init() {
            socket = SocketStore(
                realtime: realtime, tokenProvider: FakeTokenProvider(), signals: signals,
                sleeper: FakeSleeper(), heartbeatInterval: nil
            )
        }
        func open() async {
            socket.start()
            _ = await waitUntil { realtime.connectTokens.count >= 1 }
            realtime.emit(.opened)
            _ = await waitUntil { socket.state == .open }
        }
    }

    @Test func aPresenceFrameOnTheSocketUpdatesTheList() async {
        let rig = Rig(); let socket = SocketRig()
        rig.chat.friendsOnlineResult = .success(FriendsOnlineDto(online: ["an"]))
        rig.store.attach(to: socket.socket)
        await socket.open()
        await rig.store.refresh()

        socket.realtime.emit(.frame(.presence(userId: "binh", online: true)))
        #expect(await waitUntil { rig.store.friends.map(\.id) == ["an", "binh"] })

        socket.realtime.emit(.frame(.presence(userId: "an", online: false)))
        #expect(await waitUntil { rig.store.friends.map(\.id) == ["binh"] })
    }

    @Test func aReconnectPullsAgainButTheFirstOpenDoesNot() async {
        let rig = Rig(); let socket = SocketRig()
        rig.store.attach(to: socket.socket)
        await socket.open() // first open of the session
        #expect(rig.chat.friendsOnlineCalls == 0)

        socket.realtime.emit(.closed(reason: "network"))
        #expect(await waitUntil { socket.socket.state == .backoff(attempt: 0) })
        // reconnect now, as the wake / network-up signal does
        socket.signals.emit(.networkUp)
        #expect(await waitUntil { socket.realtime.connectTokens.count == 2 })
        socket.realtime.emit(.opened)

        #expect(await waitUntil { rig.chat.friendsOnlineCalls == 1 })
    }

    @Test func activationPullsAtOnce() async {
        let rig = Rig(); let socket = SocketRig()
        rig.store.attach(to: socket.socket)
        await socket.open()

        socket.signals.emit(.activated)

        #expect(await waitUntil { rig.chat.friendsOnlineCalls == 1 })
    }

    @Test func resetForgetsEveryoneAndStopsListening() async {
        let rig = Rig(); let socket = SocketRig()
        rig.chat.friendsOnlineResult = .success(FriendsOnlineDto(online: ["an"]))
        rig.store.attach(to: socket.socket)
        await socket.open()
        await rig.store.refresh()
        #expect(rig.store.friends.count == 1)

        rig.store.reset()
        #expect(rig.store.friends.isEmpty)
        #expect(rig.store.state == .idle)

        socket.realtime.emit(.frame(.presence(userId: "binh", online: true)))
        socket.signals.emit(.activated)
        try? await Task.sleep(for: .milliseconds(100))
        #expect(rig.store.friends.isEmpty)
        #expect(rig.chat.friendsOnlineCalls == 1) // only the pull before the reset
    }
}
