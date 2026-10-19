import Foundation
import Testing
@testable import OttApplication
import OttDomain
import OttKernel

@Suite struct BackoffTests {
    @Test func scheduleDoublesFromHalfASecondAndCapsAtThirty() {
        let backoff = Backoff(jitter: 0)
        let seconds = (0..<9).map { backoff.ceiling(attempt: $0) }
        #expect(seconds == [0.5, 1, 2, 4, 8, 16, 30, 30, 30])
    }

    @Test func zeroJitterGivesTheFullCeiling() {
        let backoff = Backoff()
        #expect(backoff.delay(attempt: 3, random: 0) == .seconds(4))
    }

    @Test func jitterReducesTheDelayByUpToHalf() {
        let backoff = Backoff(jitter: 0.5)
        #expect(backoff.delay(attempt: 3, random: 1) == .seconds(2))
        #expect(backoff.delay(attempt: 3, random: 0.5) == .seconds(3))
    }

    @Test func everyJitteredDelayStaysInsideItsBand() {
        let backoff = Backoff()
        for attempt in 0..<40 {
            let ceiling = backoff.ceiling(attempt: attempt)
            for random in stride(from: 0.0, through: 1.0, by: 0.1) {
                let delay = backoff.delay(attempt: attempt, random: random)
                #expect(delay >= .seconds(ceiling * 0.5))
                #expect(delay <= .seconds(ceiling))
            }
        }
    }

    @Test func aHugeAttemptNumberDoesNotOverflow() {
        #expect(Backoff().ceiling(attempt: 100_000) == 30)
        #expect(Backoff().ceiling(attempt: -1) == 0.5)
    }
}

@MainActor
@Suite struct SocketStoreTests {
    @MainActor private struct Rig {
        let store: SocketStore
        let realtime = FakeRealtime()
        let signals = FakeSignals()
        let tokens = FakeTokenProvider()
        let sleeper = FakeSleeper()
        let events: EventLog

        init(random: @escaping @Sendable () -> Double = { 0 }, heartbeat: Duration? = nil) {
            let log = EventLog()
            events = log
            let realtime = realtime, signals = signals, tokens = tokens, sleeper = sleeper
            store = SocketStore(
                realtime: realtime, tokenProvider: tokens, signals: signals, sleeper: sleeper,
                random: random, heartbeatInterval: heartbeat
            )
            store.addEventHandler { log.events.append($0) }
        }
    }

    @MainActor final class EventLog { var events: [SocketEvent] = [] }

    /// Starts and opens the socket.
    private func openSocket(_ rig: Rig) async {
        rig.store.start()
        _ = await waitUntil { rig.realtime.connectTokens.count >= 1 }
        rig.realtime.emit(.opened)
        _ = await waitUntil { rig.store.state == .open }
    }

    // MARK: transitions

    @Test func startConnectsWithTheAccessTokenThenOpens() async {
        let rig = Rig()
        #expect(rig.store.state == .disconnected)
        rig.store.start()
        #expect(rig.store.state == .connecting)
        #expect(await waitUntil { rig.realtime.connectTokens == ["tok-1"] })

        rig.realtime.emit(.opened)
        #expect(await waitUntil { rig.store.state == .open })
        #expect(rig.events.events == [.opened(isReconnect: false)])
    }

    @Test func startIsIdempotent() async {
        let rig = Rig()
        await openSocket(rig)
        rig.store.start(); rig.store.start()
        #expect(rig.store.state == .open)
        #expect(rig.realtime.connectTokens.count == 1)
    }

    @Test func aDropWaitsInBackoffThenReconnectsAndSaysItIsAReconnect() async {
        let rig = Rig()
        await openSocket(rig)

        rig.realtime.emit(.closed(reason: "network"))
        #expect(await waitUntil { rig.store.state == .backoff(attempt: 0) })
        #expect(await waitUntil { rig.sleeper.pending == 1 })
        #expect(rig.sleeper.durations == [.milliseconds(500)])

        rig.sleeper.fire()
        #expect(await waitUntil { rig.realtime.connectTokens.count == 2 })
        #expect(rig.store.state == .connecting)

        rig.realtime.emit(.opened)
        #expect(await waitUntil { rig.store.state == .open })
        #expect(rig.events.events == [.opened(isReconnect: false), .opened(isReconnect: true)])
    }

    @Test func failedAttemptsBackOffExponentiallyAndAnOpenResetsTheSchedule() async {
        let rig = Rig()
        rig.store.start()
        for (index, expected) in [500, 1000, 2000, 4000].enumerated() {
            #expect(await waitUntil { rig.realtime.connectTokens.count == index + 1 })
            rig.realtime.emit(.closed(reason: "refused"))
            #expect(await waitUntil { rig.store.state == .backoff(attempt: index) })
            #expect(await waitUntil { rig.sleeper.pending == 1 })
            #expect(rig.sleeper.durations.last == .milliseconds(expected))
            rig.sleeper.fire()
        }
        #expect(await waitUntil { rig.realtime.connectTokens.count == 5 })
        rig.realtime.emit(.opened)
        #expect(await waitUntil { rig.store.state == .open })

        rig.realtime.emit(.closed(reason: nil))
        #expect(await waitUntil { rig.store.state == .backoff(attempt: 0) })
        #expect(await waitUntil { rig.sleeper.durations.count == 5 })
        #expect(rig.sleeper.durations.last == .milliseconds(500))
    }

    @Test func theWaitIsJittered() async {
        let rig = Rig(random: { 1 })
        await openSocket(rig)
        rig.realtime.emit(.closed(reason: nil))
        #expect(await waitUntil { rig.sleeper.durations.count == 1 })
        #expect(rig.sleeper.durations == [.milliseconds(250)])
    }

    @Test func noTokenMeansBackoffNotAConnect() async {
        let rig = Rig()
        rig.tokens.set(nil)
        rig.store.start()
        #expect(await waitUntil { rig.store.state == .backoff(attempt: 0) })
        #expect(rig.realtime.connectTokens.isEmpty)
    }

    @Test func eachAttemptAsksForAFreshToken() async {
        let rig = Rig()
        rig.store.start()
        #expect(await waitUntil { rig.realtime.connectTokens == ["tok-1"] })
        rig.tokens.set("tok-2")
        rig.realtime.emit(.closed(reason: nil))
        #expect(await waitUntil { rig.sleeper.pending == 1 })
        rig.sleeper.fire()
        #expect(await waitUntil { rig.realtime.connectTokens == ["tok-1", "tok-2"] })
    }

    @Test func framesReachHandlersOnlyWhileOpen() async {
        let rig = Rig()
        rig.store.start()
        _ = await waitUntil { rig.realtime.connectTokens.count == 1 }
        let message = SocketFrame.message(OttApplicationTests.message("m1", seq: 1))
        rig.realtime.emit(.frame(message))
        rig.realtime.emit(.opened)
        rig.realtime.emit(.frame(message))
        #expect(await waitUntil { rig.events.events.count == 2 })
        #expect(rig.events.events == [.opened(isReconnect: false), .frame(message)])
    }

    // MARK: wake, network, activation

    @Test func wakeReplacesAnOpenSocketAtOnce() async {
        let rig = Rig()
        await openSocket(rig)
        rig.signals.emit(.wake)
        #expect(await waitUntil { rig.realtime.connectTokens.count == 2 })
        #expect(rig.realtime.disconnects == 1)
        #expect(rig.store.state == .connecting)
    }

    @Test func wakeCutsABackoffWaitShortAndTheOldTimerDoesNothing() async {
        let rig = Rig()
        await openSocket(rig)
        rig.realtime.emit(.closed(reason: nil))
        #expect(await waitUntil { rig.sleeper.pending == 1 })

        rig.signals.emit(.wake)
        #expect(await waitUntil { rig.realtime.connectTokens.count == 2 })
        #expect(rig.sleeper.pending == 0)
        rig.sleeper.fire()
        try? await Task.sleep(for: .milliseconds(50))
        #expect(rig.realtime.connectTokens.count == 2)
    }

    @Test func networkUpReconnectsFromBackoffButLeavesAnOpenSocketAlone() async {
        let rig = Rig()
        await openSocket(rig)
        rig.signals.emit(.networkUp)
        try? await Task.sleep(for: .milliseconds(50))
        #expect(rig.store.state == .open)
        #expect(rig.realtime.connectTokens.count == 1)

        rig.realtime.emit(.closed(reason: nil))
        #expect(await waitUntil { rig.store.state == .backoff(attempt: 0) })
        rig.signals.emit(.networkUp)
        #expect(await waitUntil { rig.realtime.connectTokens.count == 2 })
        #expect(rig.store.state == .connecting)
    }

    @Test func networkUpResetsTheBackoffSchedule() async {
        let rig = Rig()
        rig.store.start()
        for index in 0..<3 {
            #expect(await waitUntil { rig.realtime.connectTokens.count == index + 1 })
            rig.realtime.emit(.closed(reason: nil))
            #expect(await waitUntil { rig.store.state == .backoff(attempt: index) })
            if index < 2 { #expect(await waitUntil { rig.sleeper.pending == 1 }); rig.sleeper.fire() }
        }
        rig.signals.emit(.networkUp)
        #expect(await waitUntil { rig.realtime.connectTokens.count == 4 })
        rig.realtime.emit(.closed(reason: nil))
        #expect(await waitUntil { rig.store.state == .backoff(attempt: 0) })
    }

    @Test func activationReconnectsFromBackoffAndTellsListenersWhenOpen() async {
        let rig = Rig()
        await openSocket(rig)
        rig.signals.emit(.activated)
        #expect(await waitUntil { rig.events.events.contains(.activated) })
        #expect(rig.store.state == .open)
        #expect(rig.realtime.sent == [.heartbeat])

        rig.realtime.emit(.closed(reason: nil))
        #expect(await waitUntil { rig.store.state == .backoff(attempt: 0) })
        rig.signals.emit(.activated)
        #expect(await waitUntil { rig.realtime.connectTokens.count == 2 })
    }

    // MARK: stop

    @Test func stopClosesCancelsTheWaitAndIgnoresLaterSignals() async {
        let rig = Rig()
        await openSocket(rig)
        rig.realtime.emit(.closed(reason: nil))
        #expect(await waitUntil { rig.sleeper.pending == 1 })

        await rig.store.stop()
        #expect(rig.store.state == .disconnected)
        #expect(rig.realtime.disconnects == 1)
        #expect(rig.sleeper.pending == 0)

        rig.signals.emit(.wake); rig.signals.emit(.networkUp); rig.signals.emit(.activated)
        rig.realtime.emit(.closed(reason: nil))
        try? await Task.sleep(for: .milliseconds(50))
        #expect(rig.store.state == .disconnected)
        #expect(rig.realtime.connectTokens.count == 1)
    }

    @Test func aRestartAfterStopCountsAsAFirstOpen() async {
        let rig = Rig()
        await openSocket(rig)
        await rig.store.stop()
        rig.store.start()
        _ = await waitUntil { rig.realtime.connectTokens.count == 2 }
        rig.realtime.emit(.opened)
        #expect(await waitUntil { rig.events.events.count == 2 })
        #expect(rig.events.events == [.opened(isReconnect: false), .opened(isReconnect: false)])
    }

    // MARK: heartbeat and send

    @Test func heartbeatsWhileOpenAndActiveOnly() async {
        let rig = Rig(heartbeat: .seconds(60))
        await openSocket(rig)
        #expect(await waitUntil { rig.realtime.sent == [.heartbeat] })
        #expect(await waitUntil { rig.sleeper.pending == 1 })
        #expect(rig.sleeper.durations == [.seconds(60)])

        rig.sleeper.fire()
        #expect(await waitUntil { rig.realtime.sent.count == 2 })

        rig.signals.emit(.deactivated)
        try? await Task.sleep(for: .milliseconds(30))
        #expect(await waitUntil { rig.sleeper.pending == 1 })
        rig.sleeper.fire()
        try? await Task.sleep(for: .milliseconds(50))
        #expect(rig.realtime.sent.count == 2)
    }

    @Test func theHeartbeatStopsWhenTheSocketDrops() async {
        let rig = Rig(heartbeat: .seconds(60))
        await openSocket(rig)
        #expect(await waitUntil { rig.sleeper.durations.contains(.seconds(60)) })
        rig.realtime.emit(.closed(reason: nil))
        #expect(await waitUntil { rig.store.state == .backoff(attempt: 0) })
        // The heartbeat sleep was cancelled; only the backoff wait is pending.
        #expect(await waitUntil { rig.sleeper.pending == 1 })
    }

    @Test func sendGoesOutOnlyWhenOpen() async {
        let rig = Rig()
        await rig.store.send(.typing(conversationId: "c1"))
        #expect(rig.realtime.sent.isEmpty)
        await openSocket(rig)
        await rig.store.send(.typing(conversationId: "c1"))
        #expect(rig.realtime.sent == [.typing(conversationId: "c1")])
    }

    // MARK: the table

    @Test func legalEdges() {
        let all: [SocketState] = [.disconnected, .connecting, .open, .backoff(attempt: 0)]
        let legal: Set<[Int]> = [[0, 1], [1, 2], [1, 3], [1, 0], [1, 1], [2, 3], [2, 1], [2, 0], [3, 1], [3, 0]]
        for (i, from) in all.enumerated() {
            for (j, to) in all.enumerated() {
                #expect(SocketState.isLegal(from: from, to: to) == legal.contains([i, j]), "\(from) -> \(to)")
            }
        }
    }
}
