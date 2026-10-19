import Foundation
import OttDomain

// PORTS (D-62) for realtime. Implemented in OttAdapters.

/// The live WebSocket (`wss://.../ws?token=`, release #4, D-110). The port only moves frames; the
/// reconnect policy lives in `SocketStore`.
public protocol RealtimePort: Sendable {
    /// Events in order. Single consumer: the socket store. Events of a connection that was
    /// replaced by `connect` or ended by `disconnect` are never delivered.
    var events: AsyncStream<RealtimeEvent> { get }
    /// Opens a connection, replacing any open one. A browser socket cannot set a header, so the
    /// token travels as `?token=` (D-110). Does not throw: success is `.opened`, failure is `.closed`.
    func connect(token: String) async
    /// Closes the connection and delivers nothing further for it. Safe when nothing is open.
    func disconnect() async
    /// Writes one frame to the open socket. A no-op when nothing is open: a frame sent this way is
    /// cheap and disposable (typing, heartbeat).
    func send(_ frame: ClientFrame) async
}

public enum RealtimeEvent: Sendable, Equatable {
    /// The handshake finished.
    case opened
    /// A frame arrived.
    case frame(SocketFrame)
    /// The connection ended or never opened (refused, 401, network, server close).
    case closed(reason: String?)
}

/// Things the OS tells the app that mean "the socket may be dead, or the data may be stale".
/// Event-driven: nothing polls.
public protocol SystemSignalsPort: Sendable {
    /// Single consumer: the socket store.
    var signals: AsyncStream<SystemSignal> { get }
}

public enum SystemSignal: Sendable, Equatable {
    /// The network came back (unsatisfied to satisfied).
    case networkUp
    case networkDown
    /// The Mac woke from sleep. Sockets do not survive it.
    case wake
    /// The app became the active app.
    case activated
    case deactivated
}

/// A valid bearer token for the socket handshake (the socket cannot refresh by itself).
public protocol AccessTokenPort: Sendable {
    /// The current access token, refreshed first when it is about to expire. Nil when signed out.
    func accessToken() async -> String?
}
