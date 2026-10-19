import Foundation
import OttApplication
import OttDomain
import OttPlatform

/// `RealtimePort` over `URLSessionWebSocketTask`, speaking the web client's protocol
/// (`clients/web/src/modules/chat/services/chatSocket.ts`, `services/chat/.../inbound/ws`):
///
/// - URL: the configured `wss://host/ws` plus `?token=<access token>`. A browser socket cannot set
///   an `Authorization` header, so the server reads the token from the query string (D-110). This
///   client could send a header, but the server only looks at the query.
/// - Down: text frames, JSON, discriminated by `type` (`SocketFrame`).
/// - Up: text frames, JSON: `{"type":"heartbeat"}` and `{"type":"typing","conversationId":...}`.
///
/// One connection at a time. Every connection gets a task identity; an event from a task that was
/// replaced by `connect` or ended by `disconnect` is dropped, so a late close of an old socket
/// cannot be mistaken for the new one closing.
public final class URLSessionRealtimeAdapter: NSObject, RealtimePort, URLSessionWebSocketDelegate, @unchecked Sendable {
    public let events: AsyncStream<RealtimeEvent>
    private let continuation: AsyncStream<RealtimeEvent>.Continuation

    private let baseURL: URL
    private let lock = NSLock()
    private var session: URLSession?
    private var task: URLSessionWebSocketTask?
    private var opened = false

    /// - Parameter baseURL: absolute `ws:` / `wss:` URL of the socket endpoint, without the token.
    public init(baseURL: URL, configuration: URLSessionConfiguration = .ephemeral) {
        self.baseURL = baseURL
        (events, continuation) = AsyncStream.makeStream(of: RealtimeEvent.self)
        super.init()
        configuration.timeoutIntervalForRequest = 20
        session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
    }

    /// Releases the session (it retains its delegate). The app keeps one adapter for its lifetime;
    /// tests call this.
    public func invalidate() {
        let old = lock.withLock { () -> URLSessionWebSocketTask? in
            let old = task; task = nil; opened = false; return old
        }
        old?.cancel(with: .goingAway, reason: nil)
        session?.invalidateAndCancel()
        continuation.finish()
    }

    /// `base?token=<percent-encoded token>`, encoded like the web's `encodeURIComponent`.
    public static func url(base: URL, token: String) -> URL? {
        guard var components = URLComponents(url: base, resolvingAgainstBaseURL: false) else { return nil }
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-_.!~*'()")
        guard let encoded = token.addingPercentEncoding(withAllowedCharacters: allowed) else { return nil }
        components.percentEncodedQuery = "token=\(encoded)"
        return components.url
    }

    // MARK: - RealtimePort

    public func connect(token: String) async {
        guard let session, let url = Self.url(base: baseURL, token: token) else {
            continuation.yield(.closed(reason: "invalid socket URL"))
            return
        }
        let fresh = session.webSocketTask(with: url)
        let old = lock.withLock { () -> URLSessionWebSocketTask? in
            let old = task; task = fresh; opened = false; return old
        }
        old?.cancel(with: .goingAway, reason: nil)
        fresh.resume()
        receive(on: fresh)
    }

    public func disconnect() async {
        let old = lock.withLock { () -> URLSessionWebSocketTask? in
            let old = task; task = nil; opened = false; return old
        }
        old?.cancel(with: .goingAway, reason: nil)
    }

    public func send(_ frame: ClientFrame) async {
        let live = lock.withLock { opened ? task : nil }
        guard let live, let data = try? JSONCoding.encoder().encode(frame), let text = String(data: data, encoding: .utf8) else { return }
        // A failed write is followed by the close that reconnects; nothing to report here.
        try? await live.send(.string(text))
    }

    // MARK: - Receiving

    private func receive(on socket: URLSessionWebSocketTask) {
        Task { [weak self] in
            while true {
                do {
                    let message = try await socket.receive()
                    guard let self else { return }
                    guard self.isCurrent(socket) else { return }
                    self.markOpened(socket)
                    let data: Data
                    switch message {
                    case let .string(text): data = Data(text.utf8)
                    case let .data(bytes): data = bytes
                    @unknown default: continue
                    }
                    // A frame this client cannot read is skipped, never fatal: the contract is additive.
                    if let frame = try? JSONCoding.decoder().decode(SocketFrame.self, from: data) {
                        self.continuation.yield(.frame(frame))
                    }
                } catch {
                    self?.finish(socket, reason: error.localizedDescription)
                    return
                }
            }
        }
    }

    private func isCurrent(_ socket: URLSessionWebSocketTask) -> Bool {
        lock.withLock { task === socket }
    }

    /// `.opened` exactly once per connection, from the delegate or, if a frame beat it, from the
    /// receive loop.
    private func markOpened(_ socket: URLSessionWebSocketTask) {
        let first = lock.withLock { () -> Bool in
            guard task === socket, !opened else { return false }
            opened = true
            return true
        }
        if first { continuation.yield(.opened) }
    }

    /// `.closed` exactly once per connection; nothing for a task that is no longer current.
    private func finish(_ socket: URLSessionWebSocketTask, reason: String?) {
        let current = lock.withLock { () -> Bool in
            guard task === socket else { return false }
            task = nil; opened = false
            return true
        }
        if current { continuation.yield(.closed(reason: reason)) }
    }

    // MARK: - URLSessionWebSocketDelegate

    public func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) {
        markOpened(webSocketTask)
    }

    public func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        finish(webSocketTask, reason: reason.flatMap { String(data: $0, encoding: .utf8) } ?? "closed (\(closeCode.rawValue))")
    }

    /// A refused handshake (401 on `$connect`, no network) ends here, without a delegate close.
    public func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
        guard let socket = task as? URLSessionWebSocketTask else { return }
        finish(socket, reason: error?.localizedDescription ?? "closed")
    }
}
