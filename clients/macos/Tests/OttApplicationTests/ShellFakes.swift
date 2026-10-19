import Foundation
@testable import OttApplication
import OttDomain
import OttKernel

func makeMessage(
    id: String = "m1", conversationId: String = "c1", senderId: String = "other", sender: String? = "Lan",
    kind: MessageKind = .text, body: String = "hello", retracted: Bool = false, filename: String? = nil
) -> MessageDto {
    MessageDto(
        id: id, conversationId: conversationId, senderId: senderId, senderDisplayName: sender, kind: kind, body: body,
        clientMsgId: "cm-\(id)", seq: 1, createdAt: "2026-01-01T00:00:00Z",
        media: filename.map { MediaDto(key: "k", contentType: "application/pdf", sizeBytes: 1, filename: $0) },
        retractedAt: retracted ? "2026-01-01T00:01:00Z" : nil
    )
}

func makeConversation(_ id: String, unread: Int) -> ConversationDto {
    ConversationDto(id: id, kind: .direct, createdAt: "2026-01-01T00:00:00Z", unreadCount: unread)
}

final class FakeNotifications: NotificationPort, @unchecked Sendable {
    private let lock = NSLock()
    private var _status: NotificationAuthorization
    private var _posted: [NotificationContent] = []
    private var _requests = 0
    private var _removed: [String] = []
    var grantOnRequest = true
    let taps: AsyncStream<String>
    private let tapContinuation: AsyncStream<String>.Continuation

    init(status: NotificationAuthorization = .notDetermined) {
        _status = status
        (taps, tapContinuation) = AsyncStream.makeStream(of: String.self)
    }

    var posted: [NotificationContent] { lock.withLock { _posted } }
    var requests: Int { lock.withLock { _requests } }
    var removed: [String] { lock.withLock { _removed } }
    func tap(_ conversationId: String) { tapContinuation.yield(conversationId) }

    func authorization() async -> NotificationAuthorization { lock.withLock { _status } }
    func requestAuthorization() async -> Bool {
        lock.withLock {
            _requests += 1
            _status = grantOnRequest ? .granted : .denied
            return grantOnRequest
        }
    }
    func post(_ content: NotificationContent) async { lock.withLock { _posted.append(content) } }
    func removeDelivered(conversationId: String) async { lock.withLock { _removed.append(conversationId) } }
}

@MainActor
final class FakeActivation: ActivationPort {
    var isAppActive: Bool
    private let hub = Broadcaster<ActivationEvent>()
    init(active: Bool) { isAppActive = active }
    func events() -> AsyncStream<ActivationEvent> { hub.subscribe() }
    func emit(_ event: ActivationEvent) { hub.send(event) }
}

@MainActor
final class FakeBadge: BadgePort {
    private(set) var calls: [String?] = []
    func setBadge(_ label: String?) { calls.append(label) }
}

@MainActor
final class FakeHotkey: HotkeyPort {
    private(set) var registered: [HotkeyCombo] = []
    private(set) var unregisterCalls = 0
    var failWith: HotkeyError?
    private let hub = Broadcaster<Void>()
    func register(_ combo: HotkeyCombo) throws {
        if let failWith { throw failWith }
        registered.append(combo)
    }
    func unregister() { unregisterCalls += 1 }
    func presses() -> AsyncStream<Void> { hub.subscribe() }
    func press() { hub.send(()) }
}

final class FakeLoginItem: LoginItemPort, @unchecked Sendable {
    private let lock = NSLock()
    private var _status: LoginItemStatus
    var failure: (any Error)?
    init(_ status: LoginItemStatus = .disabled) { _status = status }
    var status: LoginItemStatus { lock.withLock { _status } }
    func setEnabled(_ enabled: Bool) throws {
        if let failure { throw failure }
        lock.withLock { _status = enabled ? .enabled : .disabled }
    }
    func openSettings() {}
}

final class FakeSender: TextMessageSenderPort, @unchecked Sendable {
    struct Sent: Equatable { let conversationId: String; let body: String; let clientMsgId: String }
    private let lock = NSLock()
    private var _sent: [Sent] = []
    var failures = 0
    var sent: [Sent] { lock.withLock { _sent } }
    func sendText(conversationId: String, body: String, clientMsgId: String) async throws {
        let shouldFail = lock.withLock { () -> Bool in
            _sent.append(Sent(conversationId: conversationId, body: body, clientMsgId: clientMsgId))
            if failures > 0 { failures -= 1; return true }
            return false
        }
        if shouldFail { throw APIError.transport("offline") }
    }
}

/// Lets a test wait for a condition on the main actor without sleeping a fixed time.
@MainActor
func eventually(_ condition: @MainActor () -> Bool) async {
    for _ in 0..<200 {
        if condition() { return }
        try? await Task.sleep(for: .milliseconds(5))
    }
}
