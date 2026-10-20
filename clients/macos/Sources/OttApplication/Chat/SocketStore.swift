import Foundation
import Observation
import OttDomain
import OttKernel

/// Where the realtime socket is. An explicit enum like `SessionState` (plan L10).
public enum SocketState: Sendable, Equatable {
    case disconnected
    case connecting
    case open
    /// Waiting to try again. `attempt` is 0 for the first wait after a drop.
    case backoff(attempt: Int)

    /// The legal edges. Anything else is refused and the state stays put.
    ///
    ///     disconnected -> connecting
    ///     connecting   -> open | backoff | disconnected | connecting (restart)
    ///     open         -> backoff | connecting (forced reconnect) | disconnected
    ///     backoff      -> connecting | disconnected
    public static func isLegal(from: SocketState, to: SocketState) -> Bool {
        switch (from, to) {
        case (.disconnected, .connecting): true
        case (.connecting, .open), (.connecting, .backoff), (.connecting, .disconnected), (.connecting, .connecting): true
        case (.open, .backoff), (.open, .connecting), (.open, .disconnected): true
        case (.backoff, .connecting), (.backoff, .disconnected): true
        default: false
        }
    }
}

/// Returned by `addEventHandler` / `addUpdateHandler`; hand it back to the matching `remove...` to unsubscribe.
public struct HandlerToken: Hashable, Sendable {
    let id: Int
}

/// What the socket store tells whoever is listening (`SocketStore.addEventHandler`).
public enum SocketEvent: Sendable, Equatable {
    /// A frame arrived on the open socket.
    case frame(SocketFrame)
    /// The socket opened. `isReconnect` is true for every open after the first of a session. The
    /// socket is a delivery optimisation, not the system of record (FR-3.6): whatever was missed
    /// while it was down comes from `/sync`.
    case opened(isReconnect: Bool)
    /// The app became active while a session is live: a sync trigger.
    case activated
}

/// The realtime connection of one signed-in session, with its reconnect policy.
///
/// Event-driven, no polling: a drop schedules exactly one backoff wait (exponential, jittered, see
/// `Backoff`), and these signals cut that wait short and reconnect at once:
///
/// - **wake** from sleep (a socket does not survive it, even when it still looks open),
/// - **network up**,
/// - **app activation**.
///
/// The one timer that is not a retry is the presence heartbeat (D-10): one empty frame every 60s
/// while the socket is open and the app is active. "Online" is a heartbeat within two minutes.
@MainActor
@Observable
public final class SocketStore {
    public private(set) var state: SocketState = .disconnected

    @ObservationIgnored private let realtime: any RealtimePort
    @ObservationIgnored private let tokenProvider: any AccessTokenPort
    @ObservationIgnored private let sleeper: any Sleeper
    @ObservationIgnored private let backoff: Backoff
    @ObservationIgnored private let random: @Sendable () -> Double
    @ObservationIgnored private let heartbeatInterval: Duration?

    @ObservationIgnored private var handlers: [(token: HandlerToken, call: @MainActor (SocketEvent) -> Void)] = []
    @ObservationIgnored private var nextHandlerId = 0
    @ObservationIgnored private var wanted = false
    @ObservationIgnored private var hasOpened = false
    @ObservationIgnored private var attempt = 0
    /// Whether the app is the active one; follows the system signals. True until told otherwise.
    @ObservationIgnored public private(set) var isActive = true
    /// Bumped by every start of a connect, a backoff or a forced reconnect, and by `stop`. A task
    /// that wakes under a newer epoch than its own is stale and does nothing.
    @ObservationIgnored private var epoch = 0
    @ObservationIgnored private var pending: Task<Void, Never>?
    @ObservationIgnored private var heartbeat: Task<Void, Never>?
    @ObservationIgnored private var realtimeTask: Task<Void, Never>?
    @ObservationIgnored private var signalsTask: Task<Void, Never>?

    /// - Parameter heartbeatInterval: nil turns the heartbeat off.
    public init(
        realtime: any RealtimePort,
        tokenProvider: any AccessTokenPort,
        signals: any SystemSignalsPort,
        sleeper: any Sleeper = SystemSleeper(),
        backoff: Backoff = .standard,
        random: @escaping @Sendable () -> Double = { Double.random(in: 0..<1) },
        heartbeatInterval: Duration? = .seconds(60)
    ) {
        self.realtime = realtime; self.tokenProvider = tokenProvider; self.sleeper = sleeper
        self.backoff = backoff; self.random = random; self.heartbeatInterval = heartbeatInterval

        let events = realtime.events
        realtimeTask = Task { [weak self] in
            for await event in events {
                guard let self else { return }
                self.handle(event)
            }
        }
        let systemSignals = signals.signals
        signalsTask = Task { [weak self] in
            for await signal in systemSignals {
                guard let self else { return }
                await self.handle(signal)
            }
        }
    }

    deinit {
        realtimeTask?.cancel(); signalsTask?.cancel(); pending?.cancel(); heartbeat?.cancel()
    }

    /// Several listeners are allowed: the chat state, the sync trigger. A handler lives until
    /// `removeEventHandler`; a per-user listener must remove itself when its user signs out.
    @discardableResult
    public func addEventHandler(_ handler: @escaping @MainActor (SocketEvent) -> Void) -> HandlerToken {
        nextHandlerId += 1
        let token = HandlerToken(id: nextHandlerId)
        handlers.append((token, handler))
        return token
    }

    public func removeEventHandler(_ token: HandlerToken) {
        handlers.removeAll { $0.token == token }
    }

    // MARK: - Actions

    /// A session is live: connect, and keep connected. Idempotent.
    public func start() {
        wanted = true
        if state == .disconnected { beginConnect() }
    }

    /// Sign-out or shutdown: close, cancel any wait, forget that the socket ever opened.
    public func stop() async {
        wanted = false; hasOpened = false; attempt = 0
        epoch += 1
        pending?.cancel(); pending = nil
        stopHeartbeat()
        transition(to: .disconnected)
        await realtime.disconnect()
    }

    /// Sends one frame when the socket is open (typing, D-11). Dropped otherwise, on purpose.
    public func send(_ frame: ClientFrame) async {
        guard state == .open else { return }
        await realtime.send(frame)
    }

    // MARK: - Connect and backoff

    private func beginConnect() {
        epoch += 1
        let mine = epoch
        transition(to: .connecting)
        pending?.cancel()
        pending = Task { [weak self] in
            guard let self else { return }
            let token = await self.tokenProvider.accessToken()
            guard self.epoch == mine, self.wanted else { return }
            guard let token else { self.scheduleBackoff(); return }
            await self.realtime.connect(token: token)
        }
    }

    private func scheduleBackoff() {
        stopHeartbeat()
        let waiting = attempt
        attempt += 1
        epoch += 1
        let mine = epoch
        transition(to: .backoff(attempt: waiting))
        let delay = backoff.delay(attempt: waiting, random: random())
        pending?.cancel()
        pending = Task { [weak self] in
            guard let self else { return }
            do { try await self.sleeper.sleep(for: delay) } catch { return }
            guard self.epoch == mine, self.wanted else { return }
            self.beginConnect()
        }
    }

    /// Cuts any wait short, drops whatever is open, and connects again with a fresh backoff.
    private func reconnectNow() async {
        epoch += 1
        let mine = epoch
        pending?.cancel()
        stopHeartbeat()
        attempt = 0
        await realtime.disconnect()
        guard wanted, epoch == mine else { return }
        beginConnect()
    }

    // MARK: - Inputs

    func handle(_ event: RealtimeEvent) {
        switch event {
        case .opened:
            guard state == .connecting else { return }
            transition(to: .open)
            attempt = 0
            let isReconnect = hasOpened
            hasOpened = true
            startHeartbeat()
            emit(.opened(isReconnect: isReconnect))
        case let .frame(frame):
            guard state == .open else { return }
            emit(.frame(frame))
        case .closed:
            guard wanted, state == .open || state == .connecting else { return }
            scheduleBackoff()
        }
    }

    func handle(_ signal: SystemSignal) async {
        switch signal {
        case .networkUp:
            guard wanted else { return }
            switch state {
            case .backoff, .disconnected: await reconnectNow()
            case .connecting, .open: break
            }
        case .networkDown:
            break
        case .wake:
            guard wanted else { return }
            await reconnectNow()
        case .activated:
            isActive = true
            guard wanted else { return }
            if case .backoff = state { await reconnectNow() }
            if state == .open { await realtime.send(.heartbeat) }
            emit(.activated)
        case .deactivated:
            isActive = false
        }
    }

    // MARK: - Heartbeat

    private func startHeartbeat() {
        stopHeartbeat()
        guard let interval = heartbeatInterval else { return }
        heartbeat = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                if self.isActive { await self.realtime.send(.heartbeat) }
                do { try await self.sleeper.sleep(for: interval) } catch { return }
            }
        }
    }

    private func stopHeartbeat() {
        heartbeat?.cancel(); heartbeat = nil
    }

    // MARK: - Internals

    private func emit(_ event: SocketEvent) {
        for handler in handlers { handler.call(event) }
    }

    @discardableResult
    func transition(to next: SocketState) -> Bool {
        guard SocketState.isLegal(from: state, to: next) else { return false }
        state = next
        return true
    }
}
