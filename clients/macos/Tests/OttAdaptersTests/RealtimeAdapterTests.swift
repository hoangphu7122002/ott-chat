import CryptoKit
import Foundation
import Network
import Testing
@testable import OttAdapters
import OttApplication
import OttDomain

/// A minimal RFC 6455 server on loopback: enough to see the URL the client asked for, push text
/// frames, read the text frames the client sends, and drop the connection.
final class LocalWebSocketServer: @unchecked Sendable {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "local-ws")
    private let lock = NSLock()
    private var connection: NWConnection?
    private var buffer = Data()
    private var upgraded = false
    private var _requestLines: [String] = []
    private var _received: [String] = []
    private var _port: UInt16 = 0

    init() throws {
        listener = try NWListener(using: .tcp, on: .any)
        listener.newConnectionHandler = { [weak self] connection in self?.accept(connection) }
        let ready = DispatchSemaphore(value: 0)
        listener.stateUpdateHandler = { [weak self] state in
            if case .ready = state { self?.lock.withLock { self?._port = self?.listener.port?.rawValue ?? 0 }; ready.signal() }
        }
        listener.start(queue: queue)
        _ = ready.wait(timeout: .now() + 5)
    }

    deinit { listener.cancel(); connection?.cancel() }

    var port: UInt16 { lock.withLock { _port } }
    var url: URL { URL(string: "ws://127.0.0.1:\(port)/ws")! }
    /// `GET /ws?token=... HTTP/1.1`, one per handshake.
    var requestLines: [String] { lock.withLock { _requestLines } }
    /// Text frames received from the client.
    var received: [String] { lock.withLock { _received } }

    func sendText(_ text: String) {
        let payload = Data(text.utf8)
        var frame = Data([0x81])
        if payload.count < 126 { frame.append(UInt8(payload.count)) }
        else { frame.append(126); frame.append(UInt8(payload.count >> 8)); frame.append(UInt8(payload.count & 0xFF)) }
        frame.append(payload)
        lock.withLock { connection }?.send(content: frame, completion: .contentProcessed { _ in })
    }

    /// Drops the TCP connection without a close frame.
    func drop() { lock.withLock { connection }?.cancel() }

    private func accept(_ new: NWConnection) {
        lock.withLock { connection = new; buffer = Data(); upgraded = false }
        new.start(queue: queue)
        read(new)
    }

    private func read(_ connection: NWConnection) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [weak self] data, _, isComplete, error in
            guard let self else { return }
            if let data { self.lock.withLock { self.buffer.append(data) }; self.process(connection) }
            if error == nil, !isComplete { self.read(connection) }
        }
    }

    private func process(_ connection: NWConnection) {
        if !lock.withLock({ upgraded }) {
            let text = lock.withLock { String(data: buffer, encoding: .utf8) } ?? ""
            guard let end = text.range(of: "\r\n\r\n") else { return }
            let head = String(text[..<end.lowerBound])
            lock.withLock { buffer = Data(text[end.upperBound...].utf8); upgraded = true; _requestLines.append(String(head.split(separator: "\r\n").first ?? "")) }
            let key = head.split(separator: "\r\n").compactMap { line -> String? in
                let parts = line.split(separator: ":", maxSplits: 1)
                return parts.count == 2 && parts[0].lowercased() == "sec-websocket-key" ? parts[1].trimmingCharacters(in: .whitespaces) : nil
            }.first ?? ""
            let accept = Data(Insecure.SHA1.hash(data: Data((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").utf8))).base64EncodedString()
            let response = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: \(accept)\r\n\r\n"
            connection.send(content: Data(response.utf8), completion: .contentProcessed { _ in })
        }
        while let frame = nextClientFrame() {
            if frame.opcode == 0x1 { lock.withLock { _received.append(String(decoding: frame.payload, as: UTF8.self)) } }
        }
    }

    /// One masked client frame, or nil when the buffer holds less than a whole one.
    private func nextClientFrame() -> (opcode: UInt8, payload: Data)? {
        lock.withLock {
            let bytes = [UInt8](buffer)
            guard bytes.count >= 2 else { return nil }
            let opcode = bytes[0] & 0x0F
            var length = Int(bytes[1] & 0x7F)
            var offset = 2
            if length == 126 {
                guard bytes.count >= 4 else { return nil }
                length = Int(bytes[2]) << 8 | Int(bytes[3]); offset = 4
            }
            let masked = bytes[1] & 0x80 != 0
            let maskLength = masked ? 4 : 0
            guard bytes.count >= offset + maskLength + length else { return nil }
            let mask = masked ? Array(bytes[offset..<offset + 4]) : [0, 0, 0, 0]
            let start = offset + maskLength
            let payload = Data((0..<length).map { bytes[start + $0] ^ mask[$0 % 4] })
            buffer = Data(bytes[(start + length)...])
            return (opcode, payload)
        }
    }
}

/// Collects what the adapter emits.
final class EventCollector: @unchecked Sendable {
    private let lock = NSLock()
    private var _events: [RealtimeEvent] = []
    private var task: Task<Void, Never>?

    init(_ stream: AsyncStream<RealtimeEvent>) {
        task = Task { [weak self] in
            for await event in stream { self?.lock.withLock { self?._events.append(event) } }
        }
    }
    deinit { task?.cancel() }

    var events: [RealtimeEvent] { lock.withLock { _events } }
    var frames: [SocketFrame] { events.compactMap { if case let .frame(frame) = $0 { frame } else { nil } } }
    var closedCount: Int { events.filter { if case .closed = $0 { true } else { false } }.count }
    var openedCount: Int { events.filter { $0 == .opened }.count }
}

@MainActor
@Suite struct RealtimeAdapterTests {
    private let messageJSON = #"{"type":"message","message":{"id":"m1","conversationId":"c1","senderId":"u1","senderDisplayName":null,"kind":"text","body":"hello from the server","clientMsgId":"cm-1","seq":4,"createdAt":"2026-09-28T00:00:00.000Z"}}"#

    @Test func theTokenTravelsAsAnEncodedQueryParameterLikeTheWebClient() throws {
        let base = URL(string: "wss://chat.example.com/ws")!
        #expect(URLSessionRealtimeAdapter.url(base: base, token: "abc.DEF-ghi_123")?.absoluteString == "wss://chat.example.com/ws?token=abc.DEF-ghi_123")
        #expect(URLSessionRealtimeAdapter.url(base: base, token: "a b+c/d&e=f")?.absoluteString == "wss://chat.example.com/ws?token=a%20b%2Bc%2Fd%26e%3Df")
        #expect(URLSessionRealtimeAdapter.url(base: base, token: "")?.absoluteString == "wss://chat.example.com/ws?token=")
    }

    @Test func theSocketURLIsDerivedFromTheAPIBaseLikeTheWebDefault() {
        let https = APIConfig(apiBaseURL: URL(string: "https://d1.cloudfront.net/api/v1")!, supabaseURL: URL(string: "https://s.supabase.co")!, supabaseAnonKey: "k")
        #expect(https.wsURL.absoluteString == "wss://d1.cloudfront.net/ws")
        #expect(APIConfig.local(anonKey: "k").wsURL.absoluteString == "ws://127.0.0.1:3000/ws")
        let override = APIConfig(apiBaseURL: https.apiBaseURL, supabaseURL: https.supabaseURL, supabaseAnonKey: "k", wsURL: URL(string: "wss://ws.example.com/chat")!)
        #expect(override.wsURL.absoluteString == "wss://ws.example.com/chat")
    }

    @Test func connectsSendsTheTokenAndDecodesFramesAndWritesHeartbeats() async throws {
        let server = try LocalWebSocketServer()
        let adapter = URLSessionRealtimeAdapter(baseURL: server.url)
        let collector = EventCollector(adapter.events)
        defer { adapter.invalidate() }

        await adapter.connect(token: "tok en+1")
        #expect(await waitUntil { collector.openedCount == 1 })
        #expect(server.requestLines == ["GET /ws?token=tok%20en%2B1 HTTP/1.1"])

        server.sendText(messageJSON)
        server.sendText(#"{"type":"typing","conversationId":"c1","userId":"u2"}"#)
        server.sendText("this is not json") // skipped, never fatal
        server.sendText(#"{"type":"from-the-future"}"#)
        #expect(await waitUntil { collector.frames.count == 3 })
        #expect(collector.frames[0] == .message(MessageDto(
            id: "m1", conversationId: "c1", senderId: "u1", kind: .text, body: "hello from the server",
            clientMsgId: "cm-1", seq: 4, createdAt: "2026-09-28T00:00:00.000Z"
        )))
        #expect(collector.frames[1] == .typing(conversationId: "c1", userId: "u2"))
        #expect(collector.frames[2] == .unknown(type: "from-the-future"))

        await adapter.send(.heartbeat)
        await adapter.send(.typing(conversationId: "c1"))
        #expect(await waitUntil { server.received.count == 2 })
        #expect(server.received == [#"{"type":"heartbeat"}"#, #"{"conversationId":"c1","type":"typing"}"#])
        #expect(collector.closedCount == 0)
    }

    /// FR-3.10, D-181: the `presence` frame the server now sends reaches the stores as a typed frame.
    @Test func aPresenceFrameIsDecodedByTheAdapter() async throws {
        let server = try LocalWebSocketServer()
        let adapter = URLSessionRealtimeAdapter(baseURL: server.url)
        let collector = EventCollector(adapter.events)
        defer { adapter.invalidate() }

        await adapter.connect(token: "tok")
        #expect(await waitUntil { collector.openedCount == 1 })
        server.sendText(#"{"type":"presence","userId":"u2","online":true}"#)
        server.sendText(#"{"type":"presence","userId":"u2","online":false}"#)

        #expect(await waitUntil { collector.frames.count == 2 })
        #expect(collector.frames == [.presence(userId: "u2", online: true), .presence(userId: "u2", online: false)])
    }

    @Test func aDroppedConnectionIsReportedClosedExactlyOnce() async throws {
        let server = try LocalWebSocketServer()
        let adapter = URLSessionRealtimeAdapter(baseURL: server.url)
        let collector = EventCollector(adapter.events)
        defer { adapter.invalidate() }

        await adapter.connect(token: "t")
        #expect(await waitUntil { collector.openedCount == 1 })
        server.drop()
        #expect(await waitUntil { collector.closedCount >= 1 })
        try? await Task.sleep(for: .milliseconds(200))
        #expect(collector.closedCount == 1)
    }

    @Test func aRefusedConnectionIsReportedClosedNotOpened() async {
        // A port nothing listens on.
        let adapter = URLSessionRealtimeAdapter(baseURL: URL(string: "ws://127.0.0.1:1/ws")!)
        let collector = EventCollector(adapter.events)
        defer { adapter.invalidate() }

        await adapter.connect(token: "t")
        #expect(await waitUntil { collector.closedCount >= 1 })
        #expect(collector.openedCount == 0)
    }

    @Test func disconnectDeliversNothingFurtherForThatConnection() async throws {
        let server = try LocalWebSocketServer()
        let adapter = URLSessionRealtimeAdapter(baseURL: server.url)
        let collector = EventCollector(adapter.events)
        defer { adapter.invalidate() }

        await adapter.connect(token: "t")
        #expect(await waitUntil { collector.openedCount == 1 })
        await adapter.disconnect()
        server.sendText(messageJSON)
        try? await Task.sleep(for: .milliseconds(250))
        #expect(collector.frames.isEmpty)
        #expect(collector.closedCount == 0)

        // Sending on a closed adapter is a quiet no-op.
        await adapter.send(.heartbeat)
        try? await Task.sleep(for: .milliseconds(100))
        #expect(server.received.isEmpty)
    }

    @Test func connectingAgainReplacesTheOldConnectionWithoutAStaleClose() async throws {
        let server = try LocalWebSocketServer()
        let adapter = URLSessionRealtimeAdapter(baseURL: server.url)
        let collector = EventCollector(adapter.events)
        defer { adapter.invalidate() }

        await adapter.connect(token: "first")
        #expect(await waitUntil { collector.openedCount == 1 })
        await adapter.connect(token: "second")
        #expect(await waitUntil { collector.openedCount == 2 })
        try? await Task.sleep(for: .milliseconds(200))
        #expect(collector.closedCount == 0)
        #expect(server.requestLines.count == 2)
        #expect(server.requestLines.last == "GET /ws?token=second HTTP/1.1")
    }
}
